import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { scanApp } from "@/lib/security/scan-app";
import { limiter } from "@/lib/monitoring/run-checks";
import type { ApplicationRecord } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A scan can take most of a minute, so none starts late. */
const START_BUDGET_MS = 12_000;

function verifyCronSecret(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  if (token.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  let applicationId: string | undefined;
  // The dashboard "Scan" button always sends scanType "manual"; a call without one comes from the scheduler.
  let scanType: "manual" | "scheduled" | "triggered" = "scheduled";
  let customIdempotencyKey: string | undefined;

  try {
    const body = await request.json();
    applicationId = body.applicationId;
    if (body.scanType === "manual" || body.scanType === "scheduled" || body.scanType === "triggered") {
      scanType = body.scanType;
    }
    customIdempotencyKey = body.idempotencyKey;
  } catch {
    // empty body is allowed for scheduled scans
  }

  const supabase = createAdminClient();

  // A scan the server cut off never says it ended
  await supabase
    .from("security_scans")
    .update({ scan_status: "failed", error_message: "The scan took too long." })
    .eq("scan_status", "in_progress")
    .lt("scanned_at", new Date(startedAt - 10 * 60_000).toISOString());

  let appsQuery = supabase.from("applications").select("*").eq("monitoring_enabled", true).order("id").range(0, 999);
  if (applicationId) appsQuery = supabase.from("applications").select("*").eq("id", applicationId);
  const { data: apps, error: appsError } = await appsQuery;
  if (appsError) {
    return NextResponse.json({ error: appsError.message }, { status: 500 });
  }
  if (!apps?.length) {
    return NextResponse.json({ ok: true, scanned: 0, message: "No applications to scan" });
  }

  // Not everything fits in one run when there are many apps: the ones waiting longest go first
  const lastScan = new Map<string, string>();
  if (apps.length > 1) {
    const { data: recent } = await supabase
      .from("security_scans")
      .select("application_id, scanned_at")
      .order("scanned_at", { ascending: false })
      .limit(1000);
    for (const s of recent || []) if (!lastScan.has(s.application_id)) lastScan.set(s.application_id, s.scanned_at);
  }
  const queue = (apps as ApplicationRecord[]).sort((a, b) => (lastScan.get(a.id) ?? "").localeCompare(lastScan.get(b.id) ?? ""));

  const few = limiter(5);
  const results = await Promise.all(
    queue.map((app) =>
      few(async () =>
        Date.now() - startedAt > START_BUDGET_MS
          ? { appId: app.id, scanId: "", status: "left_for_next_run" }
          : scanApp(supabase, app, scanType, customIdempotencyKey)
      )
    )
  );
  return NextResponse.json({ success: true, results });
}
