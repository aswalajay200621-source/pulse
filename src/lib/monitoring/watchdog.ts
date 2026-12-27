import type { SupabaseClient } from "@supabase/supabase-js";
import { appBaseUrl } from "@/lib/alerts/create";
import { buildAlertEmail, senderEmail, sendEmail } from "@/lib/email";

/** Checks run every 5 to 10 minutes. More than half an hour without one means they stopped. */
export const LATE_MS = 35 * 60_000;

export async function checksAreRunning(admin: SupabaseClient<any, any, any>, nowMs: number = Date.now()): Promise<{ database: boolean; running: boolean; last: string | null }> {
  try {
    const { data, error } = await admin
      .from("monitoring_jobs")
      .select("completed_at")
      .eq("status", "completed")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return { database: false, running: false, last: null };
    const last: string | null = data?.completed_at ?? null;
    return { database: true, running: last != null && nowMs - new Date(last).getTime() < LATE_MS, last };
  } catch {
    return { database: false, running: false, last: null };
  }
}

/** Emails whoever runs Pulse when its checks have stopped: without them, nobody gets any alert at all. */
export async function warnIfChecksStopped(admin: SupabaseClient<any, any, any>): Promise<boolean> {
  const { running, last } = await checksAreRunning(admin);
  if (running) return false;
  const text = `Pulse's own checks have stopped${last ? `. The last one finished at ${new Date(last).toUTCString()}` : ""}. Until they run again, nobody gets alerts. What to do: open the service that calls /api/monitoring/run every 5 minutes, and check that the job is on and not failing.`;
  const { htmlContent } = buildAlertEmail({ appName: "Pulse", appUrl: "", severity: "critical", heading: "Pulse has stopped checking", intro: "", findings: [text], dashboardUrl: `${appBaseUrl()}/dashboard` });
  await sendEmail({ to: [{ email: process.env.PULSE_CONTACT_EMAIL?.trim() || senderEmail() }], subject: "🚨 Pulse has stopped checking apps", htmlContent, textContent: text });
  return true;
}
