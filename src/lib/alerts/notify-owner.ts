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
  if (saved.ok && !saved.folded) {
    const path = `/dashboard/applications/${alert.application_id}${alert.tab ? `?tab=${alert.tab}` : ""}`;
    await emailOwner(admin, { ...alert, path }, app);
  }
  return saved;
}

/** Only the email, for when the alert itself is already saved. Never throws. */
export async function emailOwner(
  admin: SupabaseClient<any, any, any>,
  message: Pick<NewAlert, "user_id" | "severity" | "title" | "description"> & { path: string },
  app: { name: string; url: string } | null
): Promise<void> {
  try {
    const { data } = await admin.auth.admin.getUserById(message.user_id);
    const email = data.user?.email;
    if (!email || !(await emailEnabled(admin, message.user_id))) return;

    const dashboardUrl = `${appBaseUrl()}${message.path}`;
    const { htmlContent } = buildAlertEmail({
      appName: escapeHtml(app?.name ?? ""),
      appUrl: escapeHtml(app?.url ?? ""),
      severity: message.severity,
      heading: escapeHtml(message.title),
      intro: app ? `App: <strong>${escapeHtml(app.name)}</strong>` : "",
      findings: [escapeHtml(message.description)],
      dashboardUrl,
    });
    await sendEmail({
      to: [{ email }],
      subject: `${message.severity === "low" ? "✅" : "🚨"} ${message.title}`,
      htmlContent,
      textContent: `${message.title}\n\n${message.description}\n\n${app ? `App: ${app.name} (${app.url})\n` : ""}View in dashboard: ${dashboardUrl}`,
    });
  } catch (err) {
    console.error("[Alerts] Email failed:", err instanceof Error ? err.message : "unknown");
  }
}
