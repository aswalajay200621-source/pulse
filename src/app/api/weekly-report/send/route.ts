/**
 * Weekly report email cron endpoint.
 * Scheduled weekly via Vercel Cron (vercel.json); also accepts POST from an external scheduler.
 * Generates this week's report for every user with apps, then emails all unsent reports.
 */
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, buildWeeklyReportEmail } from "@/lib/email";
import { buildWeeklyReportForUser } from "@/lib/reports/weekly";
import { emailEnabled } from "@/lib/alerts/create";
import { limiter } from "@/lib/monitoring/run-checks";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function verifyCronSecret(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  if (token.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

// Vercel Cron calls with GET (sending `Authorization: Bearer $CRON_SECRET`); external schedulers use POST.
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

  const supabase = createAdminClient();

  // 1. Generate this ISO week's report for every user who has at least one app.
  //    buildWeeklyReportForUser skips users who already have one, so repeat calls are safe.
  const { data: appOwners, error: ownersError } = await supabase
    .from("applications")
    .select("user_id")
    .range(0, 9999);

  if (ownersError) {
    return NextResponse.json({ error: ownersError.message }, { status: 500 });
  }

  const userIds = Array.from(new Set((appOwners || []).map((a: { user_id: string }) => a.user_id)));
  let generated = 0;
  let generateFailed = 0;
  const few = limiter(8); // a few at a time: one by one doesn't fit in a minute when there are many users
  await Promise.all(userIds.map((userId) => few(async () => {
    try {
      const result = await buildWeeklyReportForUser(supabase, userId);
      if (result.error) {
        generateFailed++;
        console.error("[WeeklyReport] Failed to generate report for a user:", result.error);
      } else if (!result.duplicate) {
        generated++;
      }
    } catch (err) {
      generateFailed++;
      console.error("[WeeklyReport] Failed to generate report for a user", err);
    }
  })));

  // 2. Email every unsent report from the past 7 days.

  // Find unsent reports from the past 7 days
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: reports, error } = await supabase
    .from("weekly_reports")
    .select("*")
    .eq("email_sent", false)
    .gte("created_at", sevenDaysAgo);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!reports?.length) {
    return NextResponse.json({ ok: true, generated, generateFailed, sent: 0, message: "No unsent reports" });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://pulse-woad-nine.vercel.app";
  let sent = 0;

  await Promise.all(reports.map((report) => few(async () => {
    try {
      if (!(await emailEnabled(supabase, report.user_id, "weekly"))) return; // turned off in Settings

      // Get user email
      const { data: userData } = await supabase.auth.admin.getUserById(report.user_id);
      const ownerEmail = userData.user?.email;
      if (!ownerEmail) return;

      const { htmlContent, textContent } = buildWeeklyReportEmail({
        periodStart: new Date(report.period_start).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        periodEnd: new Date(report.period_end).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        appsMonitored: report.apps_monitored ?? 0,
        uptimePct: report.uptime_percentage,
        incidents: report.downtime_incidents ?? 0,
        newFindings: report.new_findings ?? 0,
        recommendedActions: report.recommended_actions ?? [],
        dashboardUrl: `${baseUrl}/dashboard`,
      });

      const result = await sendEmail({
        to: [{ email: ownerEmail }],
        subject: `📊 Your Pulse Weekly Report — ${new Date(report.period_end).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`,
        htmlContent,
        textContent,
      });

      if (result.ok) {
        await supabase
          .from("weekly_reports")
          .update({ email_sent: true })
          .eq("id", report.id);
        sent++;
      }
    } catch (err) {
      console.error("[WeeklyReport] Failed to send email for report", report.id, err);
    }
  })));

  return NextResponse.json({ ok: true, generated, generateFailed, sent, total: reports.length });
}
