/**
 * Slack / Discord / Microsoft Teams / Google Chat message building and sending. No database access here, so it can be tested alone.
 *
 * Alert text can contain error messages sent by anyone who has an app's public ingest key,
 * so everything is escaped: no @everyone, no hidden links, no formatting tricks.
 */

export type AlertSeverity = "low" | "medium" | "high" | "critical";
export type MinSeverity = "low" | "medium" | "high";
export type ChannelKind = "slack" | "discord" | "teams" | "google";

export const CHANNEL_NAMES: Record<ChannelKind, string> = { slack: "Slack", discord: "Discord", teams: "Microsoft Teams", google: "Google Chat" };
export const CHANNEL_KINDS = Object.keys(CHANNEL_NAMES) as ChannelKind[];
/** Where each link is kept in notification_channels. */
export const channelColumn = (kind: ChannelKind) => `${kind}_webhook_url`;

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
 * Only real webhook addresses of these services are accepted. This is also the SSRF guard:
 * the server never sends a request to any other host.
 */
export function isValidWebhook(kind: ChannelKind, value: string): boolean {
  if (value.length > (kind === "teams" ? 700 : 400)) return false;
  if (kind === "teams") return isTeamsWebhook(value);
  if (kind === "google") return /^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[\w-]+\/messages\?key=[\w-]+&token=[\w%-]+$/.test(value);
  return kind === "slack"
    ? /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(value)
    : /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/[A-Za-z0-9_-]{20,120}$/.test(value);
}

/** Teams links come from its Workflows app and live on Microsoft's own servers. */
function isTeamsWebhook(value: string): boolean {
  if (!/^https:\/\/[\x21-\x7e]+$/.test(value) || /[\\@#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      !url.port &&
      /^([\w-]+\.)+(logic\.azure\.com|environment\.api\.powerplatform\.com)$/.test(url.hostname) &&
      /\/workflows\/[\w-]+\/triggers\/\w+\/paths\/invoke$/.test(url.pathname) &&
      Boolean(url.searchParams.get("sig"))
    );
  } catch {
    return false;
  }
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

/** Plain text pieces only (TextRun): Teams doesn't read them as formatting or links. */
export function buildTeamsPayload(m: ChannelMessage) {
  const say = (text: string, style: object = {}) => ({ type: "RichTextBlock", inlines: [{ type: "TextRun", text, ...style }] });
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            say(`${EMOJI[m.severity]} ${clip(m.title, 200)}`, { weight: "Bolder", size: "Medium" }),
            say(clip(m.description, 600)),
            ...(m.appName ? [say(`App: ${clip(m.appName, 80)}`, { isSubtle: true })] : []),
          ],
          actions: [{ type: "Action.OpenUrl", title: "Open in Pulse", url: m.link }],
        },
      },
    ],
  };
}

/** Google Chat reads "<users/all>" as "tell everyone" and "<address|text>" as a hidden link. */
export function escapeGoogle(text: string): string {
  return text.replace(/</g, "‹").replace(/>/g, "›").replace(/[*_~`]/g, "");
}

export function buildGooglePayload(m: ChannelMessage) {
  const lines = [`${EMOJI[m.severity]} *${escapeGoogle(clip(m.title, 200))}*`, escapeGoogle(clip(m.description, 600))];
  if (m.appName) lines.push(`App: ${escapeGoogle(clip(m.appName, 80))}`);
  return { text: lines.filter(Boolean).join("\n") + `\n<${m.link}|Open in Pulse>` };
}

const BUILD: Record<ChannelKind, (m: ChannelMessage) => object> = { slack: buildSlackPayload, discord: buildDiscordPayload, teams: buildTeamsPayload, google: buildGooglePayload };

/** Sends one message. Never throws and never includes the webhook URL in the error. */
export async function sendToChannel(
  kind: ChannelKind,
  url: string,
  message: ChannelMessage
): Promise<{ ok: boolean; error?: string }> {
  const label = CHANNEL_NAMES[kind];
  if (!isValidWebhook(kind, url)) return { ok: false, error: `That isn't a valid ${label} link.` };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(BUILD[kind](message)),
      redirect: "error",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (res.ok) return { ok: true };
    if (res.status === 404 || res.status === 403 || res.status === 410 || res.status === 401) {
      return { ok: false, error: `${label} says this link no longer exists. Create a new one and save it here.` };
    }
    if (res.status === 429) return { ok: false, error: `${label} is limiting messages right now. Try again in a minute.` };
    return { ok: false, error: `${label} rejected the message (${res.status}).` };
  } catch {
    return { ok: false, error: `Couldn't reach ${label}. Try again in a minute.` };
  }
}
