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
  const saved = await createAlert(admin, alert, { email: true });
  if (saved.ok && !saved.folded) {
    const path = `/dashboard/applications/${alert.application_id}${alert.tab ? `?tab=${alert.tab}` : ""}`;
    const state = await emailOwner(admin, { ...alert, path }, app);
    // A failed one stays "pending": retryAlertEmails sends it with the next monitoring run
    if (state !== "failed") await admin.from("alerts").update({ email_state: state }).eq("id", saved.id);
  }
  return saved;
}

/** Only the email, for when the alert itself is already saved. Never throws. */
export async function emailOwner(
  admin: SupabaseClient<any, any, any>,
  message: Pick<NewAlert, "user_id" | "severity" | "title" | "description"> & { path: string },
  app: { name: string; url: string } | null
): Promise<"sent" | "off" | "failed"> {
  try {
    const { data, error } = await admin.auth.admin.getUserById(message.user_id);
    if (error) return "failed";
    const email = data.user?.email;
    if (!email || !(await emailEnabled(admin, message.user_id))) return "off";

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
    const res = await sendEmail({
      to: [{ email }],
      subject: `${message.severity === "low" ? "✅" : "🚨"} ${message.title}`,
      htmlContent,
      textContent: `${message.title}\n\n${message.description}\n\n${app ? `App: ${app.name} (${app.url})\n` : ""}View in dashboard: ${dashboardUrl}`,
    });
    return res.ok ? "sent" : "failed";
  } catch (err) {
    console.error("[Alerts] Email failed:", err instanceof Error ? err.message : "unknown");
    return "failed";
  }
}
