import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAlertEmail, sendEmail } from "@/lib/email";
import { appBaseUrl, createAlert, emailEnabled, type NewAlert } from "./create";

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * createAlert (Alerts page, Slack, Discord) plus an email to the owner, unless they turned
 * alert emails off. Returns ok: false only when the alert itself couldn't be saved.
 */
export async function notifyOwner(
  admin: SupabaseClient<any, any, any>,
  alert: NewAlert,
  app: { name: string; url: string }
): Promise<{ ok: boolean }> {
  const saved = await createAlert(admin, alert);
  if (!saved.ok) return saved;

  try {
    const { data } = await admin.auth.admin.getUserById(alert.user_id);
    const email = data.user?.email;
    if (email && (await emailEnabled(admin, alert.user_id))) {
      const dashboardUrl = `${appBaseUrl()}/dashboard/applications/${alert.application_id}`;
      const { htmlContent } = buildAlertEmail({
        appName: escapeHtml(app.name),
        appUrl: escapeHtml(app.url),
        severity: alert.severity,
        heading: escapeHtml(alert.title),
        intro: `App: <strong>${escapeHtml(app.name)}</strong>`,
        findings: [escapeHtml(alert.description)],
        dashboardUrl,
      });
      await sendEmail({
        to: [{ email }],
        subject: `${alert.severity === "low" ? "✅" : "🚨"} ${alert.title}`,
        htmlContent,
        textContent: `${alert.title}\n\n${alert.description}\n\nApp: ${app.name} (${app.url})\nView in dashboard: ${dashboardUrl}`,
      });
    }
  } catch (err) {
    console.error("[Alerts] Email failed:", err instanceof Error ? err.message : "unknown");
  }
  return { ok: true };
}
