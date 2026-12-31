/**
 * Brevo (formerly Sendinblue) email utility for PULSE transactional emails.
 * Uses the REST API directly (fetch) so no SDK import issues with Next.js edge.
 */

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

function getBrevoHeaders() {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) throw new Error("BREVO_API_KEY is not set");
  return {
    "api-key": apiKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

function getSender() {
  return {
    name: process.env.BREVO_FROM_NAME ?? "Pulse",
    email: process.env.BREVO_FROM_EMAIL ?? "aswalajay200621@gmail.com",
  };
}

export interface SendEmailOptions {
  to: { email: string; name?: string }[];
  subject: string;
  htmlContent: string;
  textContent?: string;
}

export const senderEmail = () => getSender().email;

/**
 * Send a transactional email via Brevo. A short hiccup is tried once more straight away.
 * ok means Brevo took it; use emailOutcome(messageId) to learn if it was delivered.
 */
export async function sendEmail(
  opts: SendEmailOptions
): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  const first = await trySend(opts);
  if (first.ok || !first.hiccup) return first;
  await new Promise((r) => setTimeout(r, 800));
  return trySend(opts);
}

async function trySend(opts: SendEmailOptions): Promise<{ ok: boolean; error?: string; messageId?: string; hiccup?: boolean }> {
  try {
    const body = {
      sender: getSender(),
      to: opts.to,
      subject: opts.subject,
      htmlContent: opts.htmlContent,
      ...(opts.textContent ? { textContent: opts.textContent } : {}),
    };

    const res = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: getBrevoHeaders(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("[email] Brevo error:", res.status, errText);
      return { ok: false, error: `Brevo ${res.status}: ${errText}`, hiccup: res.status === 429 || res.status >= 500 };
    }

    const data = await res.json().catch(() => null);
    return { ok: true, messageId: typeof data?.messageId === "string" ? data.messageId : undefined };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[email] sendEmail failed:", msg);
    // After a timeout Brevo may already have it, so don't risk a second copy right away
    return { ok: false, error: msg, hiccup: err instanceof TypeError };
  }
}

/** What happened to a sent email: did the inbox's server take it? "unknown" while Brevo has no answer yet. */
export async function emailOutcome(messageId: string): Promise<"delivered" | "refused" | "unknown"> {
  try {
    const res = await fetch(`https://api.brevo.com/v3/smtp/statistics/events?limit=20&messageId=${encodeURIComponent(messageId)}`, {
      headers: getBrevoHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const events: string[] = res.ok ? ((await res.json())?.events ?? []).map((e: { event?: string }) => String(e.event)) : [];
    if (events.some((e) => /^(delivered|opened|clicks?|loadedByProxy)$/i.test(e))) return "delivered";
    if (events.some((e) => /bounce|blocked|invalid|spam|^error$/i.test(e))) return "refused";
  } catch {
    // Not knowing is fine
  }
  return "unknown";
}

// ─── Email templates ────────────────────────────────────────────────────────

export function buildAlertEmail(opts: {
  appName: string;
  appUrl: string;
  severity: string;
  findings: string[];
  dashboardUrl: string;
  /** Replaces the default "Security Alert" heading. HTML: escape it first. */
  heading?: string;
  /** Replaces the default "new security findings" line. Empty hides it. */
  intro?: string;
}) {
  const severityColor =
    opts.severity === "critical"
      ? "#dc2626"
      : opts.severity === "high"
        ? "#ea580c"
        : opts.heading && opts.severity === "low"
          ? "#16a34a"
        : "#ca8a04";

  const findingsList = opts.findings
    .map((f) => `<li style="margin-bottom:4px;">${f}</li>`)
    .join("");

  const htmlContent = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/></head>
<body style="font-family:Inter,Arial,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:0;">
  <div style="max-width:600px;margin:40px auto;background:#1e293b;border-radius:12px;overflow:hidden;">
    <div style="background:${severityColor};padding:20px 32px;">
      <h1 style="margin:0;font-size:20px;color:#fff;">
        ${opts.heading ?? `🚨 Security problem found in ${opts.appName}`}
      </h1>
    </div>
    <div style="padding:32px;">
      <p style="margin-top:0;">${opts.intro ?? `Pulse found new security issues in <strong>${opts.appName}</strong>:`}</p>
      <ul style="padding-left:20px;line-height:1.8;">
        ${findingsList}
      </ul>
      ${opts.appUrl ? `<p>Your app: <a href="${opts.appUrl}" style="color:#60a5fa;">${opts.appUrl}</a></p>` : ""}
      <div style="margin-top:28px;">
        <a href="${opts.dashboardUrl}" style="display:inline-block;background:#3b82f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">
          See what to do →
        </a>
      </div>
      <p style="margin-top:28px;font-size:12px;color:#94a3b8;">
        You are receiving this because alert emails are on in Pulse.<br/>
        Pulse · <a href="${opts.dashboardUrl.split("/dashboard")[0]}/dashboard/settings" style="color:#60a5fa;">Manage notifications</a>
      </p>
    </div>
  </div>
</body>
</html>`;

  const textContent = `
${opts.heading ? "PULSE ALERT" : "PULSE SECURITY ALERT"}
App: ${opts.appName} (${opts.appUrl})

${opts.heading ? "What happened" : "What we found"}:
${opts.findings.map((f) => `  • ${f}`).join("\n")}

See what to do: ${opts.dashboardUrl}
  `.trim();

  return { htmlContent, textContent };
}

export function buildWeeklyReportEmail(opts: {
  periodStart: string;
  periodEnd: string;
  appsMonitored: number;
  uptimePct: number | null;
  incidents: number;
  newFindings: number;
  recommendedActions: string[];
  dashboardUrl: string;
}) {
  const uptime =
    opts.uptimePct != null ? `${opts.uptimePct.toFixed(2)}%` : "N/A";
  const actionsList = opts.recommendedActions
    .map((a) => `<li style="margin-bottom:6px;">${a.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</li>`)
    .join("");

  const htmlContent = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/></head>
<body style="font-family:Inter,Arial,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:0;">
  <div style="max-width:600px;margin:40px auto;background:#1e293b;border-radius:12px;overflow:hidden;">
    <div style="background:#1d4ed8;padding:20px 32px;">
      <h1 style="margin:0;font-size:20px;color:#fff;">📊 Pulse Weekly Report</h1>
      <p style="margin:4px 0 0;color:#bfdbfe;font-size:14px;">${opts.periodStart} – ${opts.periodEnd}</p>
    </div>
    <div style="padding:32px;">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:24px;">
        <div style="background:#0f172a;border-radius:8px;padding:16px;">
          <div style="font-size:28px;font-weight:700;color:#34d399;">${uptime}</div>
          <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Time online</div>
        </div>
        <div style="background:#0f172a;border-radius:8px;padding:16px;">
          <div style="font-size:28px;font-weight:700;color:#60a5fa;">${opts.appsMonitored}</div>
          <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Apps watched</div>
        </div>
        <div style="background:#0f172a;border-radius:8px;padding:16px;">
          <div style="font-size:28px;font-weight:700;color:${opts.incidents > 0 ? "#f87171" : "#34d399"};">${opts.incidents}</div>
          <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Times your apps went down</div>
        </div>
        <div style="background:#0f172a;border-radius:8px;padding:16px;">
          <div style="font-size:28px;font-weight:700;color:${opts.newFindings > 0 ? "#fb923c" : "#34d399"};">${opts.newFindings}</div>
          <div style="font-size:12px;color:#94a3b8;margin-top:4px;">New security issues</div>
        </div>
      </div>
      ${
        opts.recommendedActions.length > 0
          ? `
      <h3 style="color:#f1f5f9;margin-bottom:12px;">💡 What to do next</h3>
      <ul style="padding-left:20px;line-height:1.8;color:#cbd5e1;">
        ${actionsList}
      </ul>`
          : '<p style="color:#34d399;">✅ Nothing you need to do this week. Great work!</p>'
      }
      <div style="margin-top:28px;">
        <a href="${opts.dashboardUrl}" style="display:inline-block;background:#1d4ed8;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">
          Open Dashboard →
        </a>
      </div>
      <p style="margin-top:28px;font-size:12px;color:#94a3b8;">
        Pulse · Weekly summary · <a href="${opts.dashboardUrl}/settings" style="color:#60a5fa;">Unsubscribe</a>
      </p>
    </div>
  </div>
</body>
</html>`;

  const textContent = `
PULSE WEEKLY REPORT — ${opts.periodStart} to ${opts.periodEnd}

Time online: ${uptime}
Apps watched: ${opts.appsMonitored}
Times your apps went down: ${opts.incidents}
New security issues: ${opts.newFindings}

What to do next:
${opts.recommendedActions.map((a) => `  • ${a}`).join("\n") || "  None — great week!"}

Open dashboard: ${opts.dashboardUrl}
  `.trim();

  return { htmlContent, textContent };
}
