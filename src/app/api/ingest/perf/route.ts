import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { extractBrowserFamily, scrubString } from "@/lib/errors/scrubber";
import { cleanCls, cleanMs, normalizeEndpoint, normalizeMethod, normalizePath } from "@/lib/perf/normalize";

export const dynamic = "force-dynamic";

/**
 * Performance beacons from the Pulse browser SDK: one per page load (Web Vitals)
 * plus the page's API call timings. Sent with navigator.sendBeacon as text/plain
 * (no CORS preflight), so the key may come in the body instead of a header.
 */
const MAX_BODY_BYTES = 32 * 1024;
const MAX_API_CALLS = 30;
const RATE_LIMIT_PER_MINUTE = 120;
const PAGE_VIEWS_PER_DAY = 20000;
const RETENTION_DAYS = 30;

function hashKey(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function corsFor(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { Vary: "Origin" };
  if (origin) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type, x-pulse-key";
  }
  return h;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const origin = request.headers.get("origin");

  if (Number(request.headers.get("content-length") || "0") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Payload too large" }, { status: 413 });

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const rawKey = (request.headers.get("x-pulse-key") || (typeof body.key === "string" ? body.key : "")).trim();
  if (!rawKey.startsWith("pk_") || rawKey.length > 100) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: key } = await admin
    .from("ingest_keys")
    .select("id, application_id, user_id, allowed_origins, revoked_at")
    .eq("key_hash", hashKey(rawKey))
    .eq("kind", "ingest")
    .maybeSingle();
  if (!key || key.revoked_at) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const allowed: string[] = key.allowed_origins || [];
  if (origin && allowed.length > 0 && !allowed.some((o) => o.trim().toLowerCase() === origin.toLowerCase())) {
    return new NextResponse(null, { status: 403, headers: { Vary: "Origin" } });
  }
  const cors = corsFor(origin);

  // Rate limits: per key per minute, and page views per app per day
  const now = new Date();
  const windowMinute = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString();
  const { data: minuteCount, error: rlErr } = await admin.rpc("bump_perf_rate_limit", {
    p_key_id: key.id,
    p_window: windowMinute,
  });
  if (rlErr) return NextResponse.json({ error: "Unavailable" }, { status: 503, headers: cors });
  if (typeof minuteCount === "number" && minuteCount > RATE_LIMIT_PER_MINUTE) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429, headers: cors });
  }

  // Shared fields
  const releaseRaw = typeof body.release === "string" ? body.release.trim() : "";
  const release = /^[A-Za-z0-9._\-+@/]{1,100}$/.test(releaseRaw) ? releaseRaw : null;
  const environment =
    typeof body.environment === "string" && body.environment.trim()
      ? scrubString(body.environment.trim()).slice(0, 40)
      : null;

  // 1. Page view
  let pageInserted = 0;
  const page = body.page && typeof body.page === "object" ? (body.page as Record<string, unknown>) : null;
  if (page) {
    const row = {
      application_id: key.application_id,
      user_id: key.user_id,
      route: normalizePath(String(page.route ?? "/")),
      lcp_ms: cleanMs(page.lcp),
      fcp_ms: cleanMs(page.fcp),
      ttfb_ms: cleanMs(page.ttfb),
      load_ms: cleanMs(page.load),
      inp_ms: cleanMs(page.inp),
      cls: cleanCls(page.cls),
      browser: extractBrowserFamily(request.headers.get("user-agent") || ""),
      release,
      environment,
    };
    const hasMetric = [row.lcp_ms, row.fcp_ms, row.ttfb_ms, row.load_ms, row.inp_ms, row.cls].some((v) => v != null);
    if (hasMetric) {
      const dayAgo = new Date(now.getTime() - 86400000).toISOString();
      const { count } = await admin
        .from("perf_page_views")
        .select("id", { count: "exact", head: true })
        .eq("application_id", key.application_id)
        .gte("created_at", dayAgo);
      if ((count ?? 0) >= PAGE_VIEWS_PER_DAY) {
        return NextResponse.json({ error: "Daily limit exceeded" }, { status: 429, headers: cors });
      }
      const { error } = await admin.from("perf_page_views").insert(row);
      if (!error) pageInserted = 1;
    }
  }

  // 2. API calls
  const calls = Array.isArray(body.api) ? body.api.slice(0, MAX_API_CALLS) : [];
  const apiRows = [];
  for (const c of calls) {
    if (!c || typeof c !== "object") continue;
    const call = c as Record<string, unknown>;
    const endpoint = normalizeEndpoint(String(call.u ?? ""), origin || undefined);
    const duration = cleanMs(call.d);
    if (!endpoint || duration == null) continue;
    const status = Number(call.s);
    apiRows.push({
      application_id: key.application_id,
      user_id: key.user_id,
      method: normalizeMethod(call.m),
      endpoint,
      duration_ms: duration,
      status: Number.isInteger(status) && status >= 0 && status <= 999 ? status : null,
    });
  }
  if (apiRows.length) await admin.from("perf_api_calls").insert(apiRows);

  // Keep 30 days: clean up now and then (about 1 in 100 requests)
  if (Math.random() < 0.01) {
    const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86400000).toISOString();
    await admin.from("perf_page_views").delete().eq("application_id", key.application_id).lt("created_at", cutoff);
    await admin.from("perf_api_calls").delete().eq("application_id", key.application_id).lt("created_at", cutoff);
  }

  return NextResponse.json({ page: pageInserted, api: apiRows.length }, { status: 202, headers: cors });
}

export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: corsFor(request.headers.get("origin")) });
}
