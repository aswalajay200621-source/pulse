/**
 * Alerts as notifications on a phone or computer, through the browser's own push service.
 * Free, no account. Pulse makes its own key pair the first time and keeps it in server_settings.
 */
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChannelMessage } from "./channels";

type Admin = SupabaseClient<any, any, any>;
export interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export const MAX_DEVICES = 10;
const EMOJI: Record<ChannelMessage["severity"], string> = { low: "🟢", medium: "🟡", high: "🟠", critical: "🔴" };

/** Only the browsers' real push services. The address comes from the user, so this is also the SSRF guard. */
export function isPushEndpoint(value: string): boolean {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+(\.[\w-]+)*\.notify\.windows\.com)$/.test(url.hostname);
  } catch {
    return false;
  }
}

/** Both keys have a fixed length: 65 and 16 bytes. Anything else can never work. */
export function isPushDevice(d: { endpoint?: unknown; p256dh?: unknown; auth?: unknown } | null | undefined): d is PushDevice {
  const bytes = (v: unknown) => (typeof v === "string" && /^[\w-]+=*$/.test(v) ? Buffer.from(v, "base64url").length : 0);
  return Boolean(d) && isPushEndpoint(d!.endpoint as string) && bytes(d!.p256dh) === 65 && bytes(d!.auth) === 16;
}

async function readKeys(admin: Admin): Promise<{ publicKey: string; privateKey: string } | null> {
  const { data } = await admin.from("server_settings").select("value").eq("key", "push_keys").maybeSingle();
  try {
    return data?.value ? JSON.parse(data.value) : null;
  } catch {
    return null;
  }
}

/** Null when it can't work yet (migration 32 hasn't been run). */
export async function pushPublicKey(admin: Admin): Promise<string | null> {
  const saved = await readKeys(admin);
  if (saved) return saved.publicKey;
  const { error } = await admin.from("server_settings").insert({ key: "push_keys", value: JSON.stringify(generateVAPIDKeys()) });
  // Someone else may have been first: the saved pair always wins
  if (error && error.code !== "23505") return null;
  return (await readKeys(admin))?.publicKey ?? null;
}

/** Sends to every device of one user. Devices that are gone are forgotten. Never throws. */
export async function sendPushAlert(admin: Admin, userId: string, message: ChannelMessage, siteUrl: string): Promise<{ sent: number; failed: number }> {
  try {
    const { data: devices } = await admin.from("push_devices").select("endpoint, p256dh, auth").eq("user_id", userId).limit(MAX_DEVICES);
    if (!devices?.length) return { sent: 0, failed: 0 };
    const keys = await readKeys(admin);
    if (!keys) return { sent: 0, failed: devices.length };
    const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
    const body = JSON.stringify({ title: `${EMOJI[message.severity]} ${cut(message.title, 120)}`, body: cut(message.description, 300), link: message.link });
    const results = await Promise.all(
      devices.map(async (d): Promise<boolean> => {
        if (!isPushDevice(d)) return false;
        try {
          const req = generateRequestDetails({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, body, {
            vapidDetails: { subject: siteUrl, ...keys },
            TTL: 24 * 60 * 60,
            urgency: message.severity === "low" ? "normal" : "high",
          });
          const send = () => fetch(req.endpoint, { method: "POST", headers: req.headers, body: new Uint8Array(req.body), redirect: "error", signal: AbortSignal.timeout(5000) });
          let res = await send();
          if (res.status === 429 || res.status >= 500) {
            await new Promise((r) => setTimeout(r, 1000));
            res = await send();
          }
          if (res.status === 404 || res.status === 410) await admin.from("push_devices").delete().eq("endpoint", d.endpoint);
          return res.ok;
        } catch {
          return false;
        }
      })
    );
    const sent = results.filter(Boolean).length;
    return { sent, failed: results.length - sent };
  } catch {
    return { sent: 0, failed: 1 };
  }
}
