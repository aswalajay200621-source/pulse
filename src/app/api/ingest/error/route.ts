import { explainError } from "@/lib/plain-words";
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { scrubString, scrubSecrets, scrubRoute, scrubStack, extractBrowserFamily } from "@/lib/errors/scrubber";
import { computeFingerprint, deriveSeverity } from "@/lib/errors/fingerprint";
import { symbolicateStack } from "@/lib/errors/symbolicate";
import { alertError } from "@/lib/errors/alert-error";
import { fromVisitor, storySentence } from "@/lib/errors/story";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024; // 64 KB (SDK payloads include breadcrumbs)
const BREADCRUMB_LEVELS = new Set(["info", "warning", "error"]);

type Breadcrumb = { t: number | null; type: string; message: string; level: string };

/** Keep the last 30 breadcrumbs, scrubbed and truncated; drop anything malformed. */
function sanitizeBreadcrumbs(input: unknown): Breadcrumb[] | null {
  if (!Array.isArray(input)) return null;
  const out: Breadcrumb[] = [];
  for (const raw of input.slice(-30)) {
    if (!raw || typeof raw !== "object") continue;
    const c = raw as Record<string, unknown>;
    const type = String(c.type ?? "custom");
    // http/navigation crumbs contain URLs: full scrub. Others (click selectors like
    // "button#pay", console text) only get the secret/PII rules, not the URL rules.
    const scrub = type === "http" || type === "navigation" ? scrubString : scrubSecrets;
    const message = truncate(scrub(String(c.message ?? "")), 300);
    if (!message) continue;
    const t = Number(c.t);
    out.push({
      t: Number.isFinite(t) ? t : null,
      type: truncate(scrubSecrets(type), 20),
      message,
      level: BREADCRUMB_LEVELS.has(String(c.level)) ? String(c.level) : "info",
    });
  }
  return out.length ? out : null;
}
const RATE_LIMIT_PER_MINUTE = 60;
const RATE_LIMIT_PER_DAY = 2000;

function hashKey(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function truncate(s: string | null | undefined, maxLen: number): string {
  if (!s) return "";
  return s.slice(0, maxLen);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  // 1. Body size guard
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }

  // 2. Read and size-check body
  let rawBody: string;
  try {
    rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  // 3. Parse JSON — strict shape validation
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
    if (!payload || typeof payload !== "object") throw new Error();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (
    typeof payload.message !== "string" ||
    typeof payload.name !== "string" ||
    typeof payload.stack !== "string"
  ) {
    return NextResponse.json({ error: "Missing required fields: message, name, stack" }, { status: 422 });
  }

  // 4. Authenticate ingest key
  const rawKey = request.headers.get("x-pulse-key");
  if (!rawKey) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const keyHash = hashKey(rawKey.trim());
  const supabaseAdmin = createAdminClient();

  const { data: ingestKey, error: keyErr } = await supabaseAdmin
    .from("ingest_keys")
    .select("id, application_id, user_id, allowed_origins, revoked_at")
    .eq("key_hash", keyHash)
    .eq("kind", "ingest") // secret upload keys (pu_) can never send errors
    .maybeSingle();

  if (keyErr || !ingestKey || ingestKey.revoked_at) {
    // Generic 401 — do not reveal which field failed
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 5. CORS / Origin check
  const origin = request.headers.get("origin");
  const allowedOrigins: string[] = ingestKey.allowed_origins || [];

  if (origin && allowedOrigins.length > 0) {
    const isAllowed = allowedOrigins.some((o) => {
      const normalized = o.trim().toLowerCase();
      return origin.toLowerCase() === normalized;
    });
    if (!isAllowed) {
      return new NextResponse(null, {
        status: 403,
        headers: { "Vary": "Origin" },
      });
    }
  }

  // Build CORS response headers for allowed browser requests
  // (origin is either allow-listed above, or the key has no allow-list: any site may send)
  const corsHeaders: Record<string, string> = { "Vary": "Origin" };
  if (origin) {
    corsHeaders["Access-Control-Allow-Origin"] = origin;
    corsHeaders["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    corsHeaders["Access-Control-Allow-Headers"] = "Content-Type, x-pulse-key";
  }

  // 6. Rate limiting — per-minute and per-day
  const now = new Date();
  const windowMinute = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString();

  // Upsert minute counter via RPC
  let minuteCount = 0;
  try {
    const rpcRes = await supabaseAdmin.rpc("upsert_error_rate_limit", {
      p_key_id: ingestKey.id,
      p_window: windowMinute,
    });
    // rpc returns the first row's value directly in data when it's a scalar table function
    if (Array.isArray(rpcRes.data) && rpcRes.data.length > 0) {
      minuteCount = (rpcRes.data[0] as { count: number }).count ?? 0;
    }
  } catch { /* rate limit table may not exist yet — degrade gracefully */ }
  if (minuteCount > RATE_LIMIT_PER_MINUTE) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429, headers: corsHeaders });
  }

  // Check 24h count for this application
  const dayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { count: dayCount } = await supabaseAdmin
    .from("error_events")
    .select("*", { count: "exact", head: true })
    .eq("application_id", ingestKey.application_id)
    .gte("occurred_at", dayStart);

  if ((dayCount ?? 0) >= RATE_LIMIT_PER_DAY) {
    return NextResponse.json({ error: "Daily limit exceeded" }, { status: 429, headers: corsHeaders });
  }

  // 7. Extract and scrub fields
  const errorName = truncate(scrubString(String(payload.name)), 200);
  const errorMessage = truncate(scrubString(String(payload.message)), 500);
  const rawStack = truncate(String(payload.stack), 10000);
  const route = payload.route ? scrubRoute(String(payload.route)) : "/";
  // Releases are version labels or git SHAs: allow a safe charset instead of scrubbing
  // (the scrubber would redact a 40-char SHA and break source map matching).
  const releaseRaw = typeof payload.release === "string" ? payload.release.trim() : "";
  const release = /^[A-Za-z0-9._\-+@/]{1,100}$/.test(releaseRaw) ? releaseRaw : null;
  const environment = typeof payload.environment === "string" && payload.environment.trim()
    ? truncate(scrubString(payload.environment.trim()), 40)
    : null;
  const breadcrumbs = sanitizeBreadcrumbs(payload.breadcrumbs);
  const rawUA = payload.userAgent ? String(payload.userAgent) : request.headers.get("user-agent") || "";
  const userAgentFamily = extractBrowserFamily(rawUA);

  // Map minified browser frames back to original source when maps exist for this release.
  // Scrubbing runs after symbolication, on the readable stack.
  const { stack: resolvedStack, symbolicated } = release
    ? await symbolicateStack(supabaseAdmin, ingestKey.application_id, release, rawStack)
    : { stack: rawStack, symbolicated: false };
  const stackExcerpt = scrubStack(resolvedStack, symbolicated ? 40 : 15);
  const rawStackExcerpt = symbolicated ? scrubStack(rawStack, 15) : null;

  // What the visitor did just before, in plain words. Made from the already cleaned history.
  const story = fromVisitor(userAgentFamily) ? storySentence(breadcrumbs, route) : null;
  const before = story ? ` Just before: ${story}` : "";

  // 8. Compute fingerprint (on the readable stack, so groups stay stable across builds)
  const fingerprint = computeFingerprint(errorName, errorMessage, resolvedStack);
  const title = `${errorName}: ${errorMessage}`.slice(0, 300);

  // 9. Upsert error group
  const nowIso = now.toISOString();

  const { data: existingGroup } = await supabaseAdmin
    .from("error_groups")
    .select("id, count_total, count_24h, status, first_seen, severity, alerted_new_at, alerted_thresholds")
    .eq("application_id", ingestKey.application_id)
    .eq("fingerprint", fingerprint)
    .maybeSingle();

  let groupId: string;
  let isNewGroup = false;
  let newCount24h = 1;

  if (existingGroup) {
    groupId = existingGroup.id;
    // Rolling 24h window: count this group's events from the last 24h, plus this one
    const { count: recentCount } = await supabaseAdmin
      .from("error_events")
      .select("id", { count: "exact", head: true })
      .eq("group_id", groupId)
      .gte("occurred_at", dayStart);
    newCount24h = (recentCount ?? 0) + 1;
    const newSeverity = deriveSeverity(route, newCount24h, new Date(existingGroup.first_seen).getTime());

    // Reopen resolved groups when they recur
    const reopened = existingGroup.status === "resolved";
    const newStatus = reopened ? "open" : existingGroup.status;

    await supabaseAdmin.from("error_groups").update({
      last_seen: nowIso,
      count_total: existingGroup.count_total + 1,
      count_24h: newCount24h,
      last_route: route,
      severity: newSeverity,
      status: newStatus,
    }).eq("id", groupId);

    if (reopened && payload.isTest !== true) {
      await alertError(supabaseAdmin, {
        user_id: ingestKey.user_id,
        application_id: ingestKey.application_id,
        severity: "high",
        title: `An error came back: ${clipTitle(title)}`,
        description: `You marked this error as fixed, but it happened again${where(route)}.${before}`,
      });
    }
  } else {
    isNewGroup = true;
    const severity = deriveSeverity(route, 1, Date.now());
    const { data: newGroup, error: insertErr } = await supabaseAdmin
      .from("error_groups")
      .insert({
        application_id: ingestKey.application_id,
        user_id: ingestKey.user_id,
        fingerprint,
        title,
        status: "open",
        last_route: route,
        severity,
        first_seen: nowIso,
        last_seen: nowIso,
        count_total: 1,
        count_24h: 1,
      })
      .select("id")
      .single();

    if (insertErr || !newGroup) {
      // Could be a race condition duplicate — try fetching the existing one
      const { data: raceGroup } = await supabaseAdmin
        .from("error_groups")
        .select("id")
        .eq("application_id", ingestKey.application_id)
        .eq("fingerprint", fingerprint)
        .maybeSingle();
      if (!raceGroup) {
        return NextResponse.json({}, { status: 202, headers: corsHeaders });
      }
      groupId = raceGroup.id;
      isNewGroup = false;
    } else {
      groupId = newGroup.id;
    }
  }

  // 10. Insert error event
  await supabaseAdmin.from("error_events").insert({
    group_id: groupId,
    application_id: ingestKey.application_id,
    user_id: ingestKey.user_id,
    route,
    user_agent_family: userAgentFamily,
    release,
    environment,
    breadcrumbs,
    symbolicated,
    raw_stack_excerpt: rawStackExcerpt,
    stack_excerpt: stackExcerpt,
    occurred_at: nowIso,
  });

  // 11. Alert logic (best-effort, never throws; skipped for test events)
  const isTestEvent = payload.isTest === true;
  // The owner chose not to hear about ignored errors
  if (!isTestEvent && existingGroup?.status !== "ignored") {
    try {
      await handleAlerts(supabaseAdmin, ingestKey, groupId, isNewGroup, newCount24h, existingGroup, title, route, before);
    } catch {
      // Swallow — alert failure must not fail ingest
    }
  }

  // 12. Return 202 immediately with no body details
  return NextResponse.json({}, { status: 202, headers: corsHeaders });
}

// Handle CORS preflight
export async function OPTIONS(request: NextRequest): Promise<NextResponse> {
  const origin = request.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-pulse-key",
    "Vary": "Origin",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return new NextResponse(null, { status: 204, headers });
}

type ExistingGroup = {
  id: string;
  count_24h: number;
  alerted_new_at: string | null;
  alerted_thresholds: Record<string, string>;
} | null;

/** The error's own words, short enough for a Slack line. Already scrubbed of private data. */
function clipTitle(title: string): string {
  const t = title.replace(/\s+/g, " ").trim();
  return t.length > 120 ? `${t.slice(0, 119)}…` : t;
}

function where(route: string | null | undefined): string {
  // "/" is also what we store when the page is unknown
  return route && route !== "/" ? ` on ${route}` : "";
}

/** " What it means: ...", when Pulse knows. */
function meaning(title: string): string {
  const plain = explainError(title);
  return plain ? ` What it means: ${plain}` : "";
}

async function handleAlerts(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  ingestKey: { application_id: string; user_id: string },
  groupId: string,
  isNewGroup: boolean,
  count24h: number,
  existingGroup: ExistingGroup,
  title: string,
  route: string | null,
  before: string
): Promise<void> {
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  // Alert a: new error group (once per day per group)
  if (isNewGroup) {
    await alertError(supabaseAdmin, {
      user_id: ingestKey.user_id,
      application_id: ingestKey.application_id,
      severity: "medium",
      title: `New error: ${clipTitle(title)}`,
      description: `Someone using your app hit this error${where(route)}. Pulse hasn't seen it before.${meaning(title)}${before}`,
    });
    await supabaseAdmin.from("error_groups").update({
      alerted_new_at: now.toISOString(),
    }).eq("id", groupId);
    return;
  }

  if (!existingGroup) return;

  // Alert b: threshold crossing (10, 100) — deduplicated per group per day
  const thresholds = [10, 100];
  const alertedThresholds: Record<string, string> = existingGroup.alerted_thresholds || {};

  for (const threshold of thresholds) {
    const key = String(threshold);
    const lastAlertedAt = alertedThresholds[key];
    if (count24h >= threshold && (!lastAlertedAt || lastAlertedAt < dayAgo)) {
      await alertError(supabaseAdmin, {
        user_id: ingestKey.user_id,
        application_id: ingestKey.application_id,
        severity: threshold >= 100 ? "high" : "medium",
        title: `This error happened ${count24h} times in 24 hours: ${clipTitle(title)}`,
        description: `It keeps happening${where(route)}.${meaning(title)}${before}`,
      });
      alertedThresholds[key] = now.toISOString();
      await supabaseAdmin.from("error_groups").update({
        alerted_thresholds: alertedThresholds,
      }).eq("id", groupId);
      break; // alert only the highest crossed threshold per ingest
    }
  }
}
