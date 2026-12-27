import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { inKnownOutage } from "./outage";
import { sendTelegramAlert, telegramConfigured } from "./telegram";
import { sendPushAlert } from "./push";
import { CHANNEL_KINDS, channelColumn, meetsMinSeverity, sendToChannel, type AlertSeverity, type MinSeverity } from "./channels";

export interface NewAlert {
  user_id: string;
  application_id: string;
  severity: AlertSeverity;
  title: string;  description: string;
  /** Tab the Slack / Discord link opens on the app page, e.g. "errors". Not saved. */
  tab?: string;
  /**
   * Often only a side effect of an outage (visitors' errors, a failed login). While the owner already
   * knows about an outage, it is saved in Pulse but not sent again. Not saved.
   */
  sideEffect?: boolean;
}

/**
 * The one way to create an alert: saves it (Alerts page, bell) and then sends it to the
 * owner's phone, computer, Telegram and team chats if they connected them. Delivery problems never reach the caller.
 */
export async function createAlert(
  client: SupabaseClient<any, any, any>,
  alert: NewAlert,
  /** An email follows: mark it as waiting in the same step, so it is sent later even if this request dies. */
  opts: { email?: boolean } = {}
): Promise<{ ok: boolean; folded?: boolean; id?: string }> {
  const { tab: _tab, sideEffect, ...row } = alert;
  const folded = sideEffect ? await inKnownOutage(createAdminClient(), alert.application_id).catch(() => false) : false;
  if (folded) row.description += " This happened during the outage Pulse already told you about.";
  const id = crypto.randomUUID();
  const saved: Record<string, unknown> = { id, ...row };
  let { error } = await client.from("alerts").insert(opts.email && !folded ? { ...saved, email_state: "pending" } : saved);
  // Before migration 29 there is no email_state column. The alert matters more than its bookkeeping.
  if (error && opts.email && !folded) ({ error } = await client.from("alerts").insert(saved));
  if (error) {
    console.error("[Alerts] Could not save alert:", error.message);
    return { ok: false };
  }
  if (!folded) await deliverToChannels(alert);
  return { ok: true, folded, id };
}

async function deliverToChannels(alert: NewAlert): Promise<void> {
  try {
    const admin = createAdminClient();
    const [{ data: channels }, { data: telegram }, { data: devices }] = await Promise.all([
      admin
        .from("notification_channels")
        .select("*")
        .eq("user_id", alert.user_id)
        .maybeSingle(),
      telegramConfigured() ? admin.from("telegram_links").select("chat_id").eq("user_id", alert.user_id).maybeSingle() : Promise.resolve({ data: null }),
      admin.from("push_devices").select("user_id").eq("user_id", alert.user_id).limit(1),
    ]);
    const chats = CHANNEL_KINDS.filter((kind) => channels?.[channelColumn(kind)]);
    if (!chats.length && !telegram && !devices?.length) return;
    if (!meetsMinSeverity(alert.severity, (channels?.min_severity as MinSeverity) ?? "low")) return;

    const { data: app } = await admin
      .from("applications")
      .select("name")
      .eq("id", alert.application_id)
      .maybeSingle();

    const message = {
      title: alert.title,
      description: alert.description,
      severity: alert.severity,
      appName: app?.name ?? null,
      link: `${appBaseUrl()}/dashboard/applications/${alert.application_id}${alert.tab ? `?tab=${alert.tab}` : ""}`,
    };
    const twice = async (send: () => Promise<{ ok: boolean; error?: string }>) => {
      const first = await send();
      if (first.ok) return first;
      await new Promise((r) => setTimeout(r, 1000));
      return send();
    };
    const sends = chats.map((kind) => twice(() => sendToChannel(kind, channels![channelColumn(kind)], message)));
    if (devices?.length) {
      sends.push(sendPushAlert(admin, alert.user_id, message, appBaseUrl()).then((r) => ({ ok: r.sent > 0, error: "No phone or computer took the notification." })));
    }
    if (telegram) sends.push(twice(() => sendTelegramAlert(telegram.chat_id, message)));
    for (const r of await Promise.all(sends)) if (!r.ok) console.error("[Alerts] Channel delivery failed:", r.error);
  } catch (err) {
    console.error("[Alerts] Channel delivery failed:", err instanceof Error ? err.message : "unknown");
  }
}

export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://pulse-woad-nine.vercel.app").replace(/\/$/, "");
}

/** Email is on unless the user turned it off in Settings. If the lookup fails, send it anyway. */
export async function emailEnabled(
  admin: SupabaseClient<any, any, any>,
  userId: string,
  kind: "alerts" | "weekly" = "alerts"
): Promise<boolean> {
  const { data } = await admin
    .from("notification_preferences")
    .select("email_enabled, weekly_report_enabled")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return true;
  return kind === "weekly" ? data.weekly_report_enabled !== false : data.email_enabled !== false;
}
