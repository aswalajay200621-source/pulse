import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordCheckAndEvaluateHealth, safeFetchWithSsrfProtection, type SafeCheckResult } from "@/lib/monitoring/engine";
import { CHECK_MAX_MS, limiter, runChecks } from "@/lib/monitoring/run-checks";
import { secondOpinion, weighOpinions } from "@/lib/monitoring/second-opinion";
import { retryAlertEmails } from "@/lib/alerts/email-retry";
import { loadMonitoredApps } from "@/lib/monitoring/load-apps";
import { runDueExpiryChecks } from "@/lib/expiry/auto";
import { runHealthCheck, recordHealthCheckResult } from "@/lib/monitoring/health-check";
import { getActiveMaintenance } from "@/lib/monitoring/maintenance";
import { checkMissedHeartbeats } from "@/lib/monitoring/heartbeats";
import { checkSlowApps } from "@/lib/monitoring/slow";
import { runDueFlowChecks } from "@/lib/flow-checks/run";
import { isDatabaseTimer } from "@/lib/monitoring/timer-auth";
import { judgeRecentUpdates } from "@/lib/updates/track";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Stop starting checks here, so results are saved well before the 60-second limit. */
const CHECK_BUDGET_MS = 45_000;
/** Whatever is still running here is left behind, so the job is always marked as finished. */
const JOB_DEADLINE_MS = 54_000;

function verifyCronSecret(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const token = authHeader.slice(7).trim();
  if (token.length !== secret.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

/** One visit never takes longer than CHECK_MAX_MS, even through several slow redirects. */
function withLimit(check: Promise<SafeCheckResult>): Promise<SafeCheckResult> {
  let timer: ReturnType<typeof setTimeout>;
  const tooSlow = new Promise<SafeCheckResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, status: "down", statusCode: null, responseTimeMs: CHECK_MAX_MS, isSlow: false, errorMessage: "No response after 10 seconds" }),
      CHECK_MAX_MS
    );
  });
  return Promise.race([check, tooSlow]).finally(() => clearTimeout(timer));
}

/** One run per 5 minutes. Counted from 2.5 minutes before, so a scheduler that is a few seconds early still counts. */
function getBucketKey(at: Date = new Date()): string {
  const date = new Date(at.getTime() + 150_000);
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const minBucket = String(Math.floor(date.getUTCMinutes() / 5) * 5).padStart(2, "0");
  return `cron-${yyyy}-${mm}-${dd}T${hh}:${minBucket}Z`;
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const supabaseAdmin = createAdminClient();
  const auth = request.headers.get("authorization");
  if (!verifyCronSecret(auth) && !(await isDatabaseTimer(supabaseAdmin, auth))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let customKey: string | undefined;
  try {
    const body = await request.json();
    if (body && typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) {
      customKey = body.idempotencyKey.trim();
    }
  } catch {
    // Empty body is fine
  }

  const idempotencyKey = customKey || getBucketKey();

  // 1. Acquire idempotent job lock
  const { data: job, error: jobInsertError } = await supabaseAdmin
    .from("monitoring_jobs")
    .insert({
      idempotency_key: idempotencyKey,
      status: "running",
    })
    .select()
    .single();

  if (jobInsertError) {
    if (jobInsertError.code === "23505") {
      return NextResponse.json({
        skipped: true,
        idempotencyKey,
        reason: "Duplicate scheduled job for this 5-minute window.",
      });
    }
    return NextResponse.json(
      { error: "Failed to initialize monitoring job", details: jobInsertError.message },
      { status: 500 }
    );
  }

  try {
    // 2. Fetch all monitoring-enabled applications (no user session required)
    const allApps = await loadMonitoredApps(supabaseAdmin);

    // Apps in a maintenance window are skipped: no checks, so no alerts and no effect on uptime
    const maintenance = await getActiveMaintenance(supabaseAdmin);

    // Heartbeats, login checks and expiry dates run alongside the uptime checks and can't break them
    const extras = Promise.allSettled([
      checkMissedHeartbeats(supabaseAdmin, maintenance),
      runDueFlowChecks(supabaseAdmin, maintenance),
      runDueExpiryChecks(supabaseAdmin),
      judgeRecentUpdates(supabaseAdmin),
      retryAlertEmails(supabaseAdmin),
      checkSlowApps(supabaseAdmin, maintenance),
    ]);

    const enabledApps = allApps.filter((a) => !maintenance.has(`${a.id}:${a.user_id}`));

    // 3. Check them all at once, a few at a time, inside the time limit
    const checks = runChecks({
      apps: enabledApps,
      budgetMs: CHECK_BUDGET_MS - (Date.now() - startedAt),
      check: (app) => withLimit(safeFetchWithSsrfProtection(app.url)),
      // The second try also asks another country, at the same time so it costs no extra time
      recheck: async (app) => weighOpinions(...(await Promise.all([withLimit(safeFetchWithSsrfProtection(app.url)), secondOpinion(app.url)]))),
      record: (app, result) => recordCheckAndEvaluateHealth(supabaseAdmin, app, result, job.id, "website"),
    });
    const backendLimit = limiter(25);
    const backends = Promise.allSettled(
      enabledApps
        .filter((app) => app.health_check_enabled && app.health_check_path)
        .map((app) =>
          backendLimit(async () => {
            if (Date.now() - startedAt > CHECK_BUDGET_MS - CHECK_MAX_MS) return;
            const result = await runHealthCheck(app.url, app.health_check_path!);
            await recordHealthCheckResult(supabaseAdmin, app, result, app.health_check_path!);
          })
        )
    );

    const deadline = new Promise<null>((r) => setTimeout(() => r(null), JOB_DEADLINE_MS - (Date.now() - startedAt)));
    const finished = await Promise.race([Promise.all([checks, extras, backends]), deadline]);
    if (!finished) console.error("[Monitoring] Ran out of time; the rest is left for the next run.");
    const summary = finished?.[0] ?? { up: 0, down: 0, leftOver: enabledApps.length };
    const [heartbeats, flows, expiries, updates, lateEmails, slowApps] = finished?.[1] ?? [];
    for (const r of [heartbeats, flows, expiries, updates, lateEmails, slowApps]) {
      if (r?.status === "rejected") console.error("[Monitoring] Extra check failed:", r.reason);
    }

    // 4. Mark job completed
    await supabaseAdmin
      .from("monitoring_jobs")
      .update({
        status: "completed",
        total_apps: enabledApps.length,
        succeeded_count: summary.up,
        failed_count: summary.down,
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    return NextResponse.json({
      success: true,
      jobId: job.id,
      idempotencyKey,
      totalApps: enabledApps.length,
      inMaintenance: allApps.length - enabledApps.length,
      missedHeartbeats: heartbeats?.status === "fulfilled" ? heartbeats.value : null,
      flowChecks: flows?.status === "fulfilled" ? flows.value.processed : null,
      expiries: expiries?.status === "fulfilled" ? expiries.value : null,
      updatesDecided: updates?.status === "fulfilled" ? updates.value : null,
      lateEmailsSent: lateEmails?.status === "fulfilled" ? lateEmails.value : null,
      slowAlerts: slowApps?.status === "fulfilled" ? slowApps.value : null,
      succeededCount: summary.up,
      failedCount: summary.down,
      leftForNextRun: summary.leftOver,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown monitoring worker error";
    await supabaseAdmin
      .from("monitoring_jobs")
      .update({
        status: "failed",
        error_message: message,
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    return NextResponse.json({ error: message, jobId: job.id }, { status: 500 });
  }
}
