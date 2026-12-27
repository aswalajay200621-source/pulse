/**
 * Telegram alerts through Pulse's own bot. Only TELEGRAM_BOT_TOKEN is needed (from @BotFather);
 * the secrets for the connect link and the webhook are made from it. Server only.
 */
import crypto from "node:crypto";
import type { ChannelMessage } from "./channels";

const EMOJI: Record<ChannelMessage["severity"], string> = { low: "🟢", medium: "🟡", high: "🟠", critical: "🔴" };
const LINK_VALID_MS = 15 * 60_000;

const token = () => process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
export const telegramConfigured = () => /^\d+:[\w-]{30,}$/.test(token());

const sign = (what: string) => crypto.createHmac("sha256", token()).update(what).digest();
/** Telegram sends this back with every webhook call, which proves the call is from Telegram. */
export const webhookSecret = () => sign("webhook").toString("hex");

async function call(method: string, body: object = {}): Promise<{ ok: boolean; status: number; result?: any }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json().catch(() => null);
    return { ok: Boolean(res.ok && data?.ok), status: res.status, result: data?.result };
  } catch {
    // The error could contain the address, and the address contains the token
    return { ok: false, status: 0 };
  }
}

/** A code for t.me/<bot>?start=<code>: says which Pulse user is connecting, signed, valid for 15 minutes. */
export function makeConnectCode(userId: string, nowMs: number = Date.now()): string {
  const id = Buffer.from(userId.replace(/-/g, ""), "hex");
  const until = Buffer.alloc(4);
  until.writeUInt32BE(Math.floor((nowMs + LINK_VALID_MS) / 1000));
  const body = Buffer.concat([id, until]);
  return Buffer.concat([body, sign(`connect:${body.toString("hex")}`).subarray(0, 16)]).toString("base64url");
}

export function readConnectCode(code: string, nowMs: number = Date.now()): string | null {
  if (!/^[\w-]{48}$/.test(code)) return null;
  const raw = Buffer.from(code, "base64url");
  if (raw.length !== 36) return null;
  const body = raw.subarray(0, 20);
  if (!crypto.timingSafeEqual(raw.subarray(20), sign(`connect:${body.toString("hex")}`).subarray(0, 16))) return null;
  if (body.readUInt32BE(16) * 1000 < nowMs) return null;
  const h = body.subarray(0, 16).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Points the bot at this site and gives the link that connects one user. */
export async function telegramConnectLink(userId: string, siteUrl: string): Promise<string | null> {
  if (!telegramConfigured()) return null;
  const [me, hook] = await Promise.all([
    call("getMe"),
    call("setWebhook", { url: `${siteUrl}/api/telegram/webhook`, secret_token: webhookSecret(), allowed_updates: ["message"] }),
  ]);
  return me.ok && hook.ok && me.result?.username ? `https://t.me/${me.result.username}?start=${makeConnectCode(userId)}` : null;
}

const clip = (text: string, max: number) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
/** Alert text can come from strangers, so nothing in it may act as formatting or a hidden link. */
export const escapeTelegram = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function buildTelegramText(m: ChannelMessage): string {
  return [
    `${EMOJI[m.severity]} <b>${escapeTelegram(clip(m.title, 200))}</b>`,
    escapeTelegram(clip(m.description, 700)),
    m.appName ? `App: ${escapeTelegram(clip(m.appName, 80))}` : "",
    `<a href="${m.link}">Open in Pulse</a>`,
  ].filter(Boolean).join("\n");
}

export async function sendTelegramText(chatId: number, text: string): Promise<{ ok: boolean; error?: string }> {
  const res = await call("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
  if (res.ok) return { ok: true };
  return { ok: false, error: res.status === 403 ? "Telegram: the bot was blocked." : `Telegram didn't take the message (${res.status}).` };
}

export const sendTelegramAlert = (chatId: number, message: ChannelMessage) => sendTelegramText(chatId, buildTelegramText(message));
