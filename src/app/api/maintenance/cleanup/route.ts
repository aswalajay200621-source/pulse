/**
 * Daily data cleanup (Vercel Cron, see vercel.json). Keeps the Privacy Policy's promises:
 * individual error events and performance data are deleted after 30 days.
 * Also clears old rate-limit counters and monitoring job logs.
 */
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { warnIfChecksStopped } from "@/lib/monitoring/watchdog";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function verifyCronSecret(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  if (token.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

const DAY = 86400000;

// Vercel Cron calls with GET; external schedulers may use POST.
export async function GET(request: NextRequest) {
  return handle(request);
}
export async function POST(request: NextRequest) {
  return handle(request);
}

async function handle(request: NextRequest) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const checksStopped = await warnIfChecksStopped(admin).catch(() => null);
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();

  const jobs: { name: string; table: string; column: string; before: string }[] = [
    { name: "error events (30 days)", table: "error_events", column: "occurred_at", before: iso(30 * DAY) },
    { name: "page views (30 days)", table: "perf_page_views", column: "created_at", before: iso(30 * DAY) },
    { name: "API calls (30 days)", table: "perf_api_calls", column: "created_at", before: iso(30 * DAY) },
    { name: "monitoring job logs (30 days)", table: "monitoring_jobs", column: "started_at", before: iso(30 * DAY) },
    { name: "scheduled job runs (30 days)", table: "heartbeat_runs", column: "created_at", before: iso(30 * DAY) },
    // Pages and reports look back 30 days at most
    { name: "website checks (90 days)", table: "monitoring_checks", column: "checked_at", before: iso(90 * DAY) },
    { name: "backend checks (90 days)", table: "health_check_results", column: "checked_at", before: iso(90 * DAY) },
    { name: "slow spells (90 days)", table: "slow_spells", column: "resolved_at", before: iso(90 * DAY) },
    { name: "GitHub messages (30 days)", table: "github_webhook_events", column: "created_at", before: iso(30 * DAY) },
    { name: "error rate limits (1 day)", table: "error_rate_limits", column: "window_minute", before: iso(DAY) },
    { name: "perf rate limits (1 day)", table: "perf_rate_limits", column: "window_minute", before: iso(DAY) },
    { name: "public rate limits (1 day)", table: "public_rate_limits", column: "window_start", before: iso(DAY) },
  ];

  const results: Record<string, number | string> = {};
  for (const job of jobs) {
    const { error, count } = await admin
      .from(job.table)
      .delete({ count: "exact" })
      .lt(job.column, job.before);
    results[job.name] = error ? "failed: " + error.message : count ?? 0;
    if (error) console.error("[Cleanup] " + job.name + " failed:", error.message);
  }

  return NextResponse.json({ ok: true, checksStopped, deleted: results });
}
