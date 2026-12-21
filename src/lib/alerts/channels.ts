/**
 * Slack / Discord message building and sending. No database access here, so it can be tested alone.
 *
 * Alert text can contain error messages sent by anyone who has an app's public ingest key,
 * so everything is escaped: no @everyone, no hidden links, no formatting tricks.
 */

export type AlertSeverity = "low" | "medium" | "high" | "critical";
export type MinSeverity = "low" | "medium" | "high";
export type ChannelKind = "slack" | "discord";

export interface ChannelMessage {
  title: string;
  description: string;
  severity: AlertSeverity;
  appName: string | null;
  link: string;
}

const RANK: Record<AlertSeverity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const EMOJI: Record<AlertSeverity, string> = { low: "🟢", medium: "🟡", high: "🟠", critical: "🔴" };
const COLOR: Record<AlertSeverity, number> = { low: 0x10b981, medium: 0xeab308, high: 0xf97316, critical: 0xdc2626 };
const SEND_TIMEOUT_MS = 4000;

export function meetsMinSeverity(severity: AlertSeverity, min: MinSeverity): boolean {
  return RANK[severity] >= RANK[min];
}

/**
 * Only real Slack / Discord webhook addresses are accepted. This is also the SSRF guard:
 * the server never sends a request to any other host.
 */
export function isValidWebhook(kind: ChannelKind, value: string): boolean {
  if (value.length > 400) return false;
  return kind === "slack"
    ? /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(value)
    : /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/[A-Za-z0-9_-]{20,120}$/.test(value);
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

/** Slack's documented escapes. Without them "<!channel>" in an error message would ping everyone. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeDiscord(text: string): string {
  return text.replace(/([\\*_`~|[\]()<>#])/g, "\\$1");
}

export function buildSlackPayload(m: ChannelMessage) {
  const title = escapeSlack(clip(m.title, 200));
  const lines = [`${EMOJI[m.severity]} *${title}*`, escapeSlack(clip(m.description, 600))];
  if (m.appName) lines.push(`App: ${escapeSlack(clip(m.appName, 80))}`);
  const text = lines.filter(Boolean).join("\n") + `\n<${m.link}|Open in Pulse>`;
  return { text, unfurl_links: false, unfurl_media: false };
}

export function buildDiscordPayload(m: ChannelMessage) {
  return {
    username: "Pulse",
    allowed_mentions: { parse: [] as string[] },
    embeds: [
      {
        title: `${EMOJI[m.severity]} ${escapeDiscord(clip(m.title, 200))}`,
        description: escapeDiscord(clip(m.description, 600)),
        url: m.link,
        color: COLOR[m.severity],
        ...(m.appName ? { footer: { text: clip(m.appName, 80) } } : {}),
      },
    ],
  };
}

/** Sends one message. Never throws and never includes the webhook URL in the error. */
export async function sendToChannel(
  kind: ChannelKind,
  url: string,
  message: ChannelMessage
): Promise<{ ok: boolean; error?: string }> {
  const label = kind === "slack" ? "Slack" : "Discord";
  if (!isValidWebhook(kind, url)) return { ok: false, error: `That isn't a valid ${label} webhook URL.` };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(kind === "slack" ? buildSlackPayload(message) : buildDiscordPayload(message)),
      redirect: "error",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (res.ok) return { ok: true };
    if (res.status === 404 || res.status === 403 || res.status === 410 || res.status === 401) {
      return { ok: false, error: `${label} says this webhook no longer exists. Create a new one and save it here.` };
    }
    if (res.status === 429) return { ok: false, error: `${label} is limiting messages right now. Try again in a minute.` };
    return { ok: false, error: `${label} rejected the message (${res.status}).` };
  } catch {
    return { ok: false, error: `Couldn't reach ${label}. Try again in a minute.` };
  }
}
