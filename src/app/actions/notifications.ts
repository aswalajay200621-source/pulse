"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { appBaseUrl } from "@/lib/alerts/create";
import { buildAlertEmail, emailOutcome, sendEmail } from "@/lib/email";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import { sendTelegramAlert, telegramConfigured, telegramConnectLink } from "@/lib/alerts/telegram";
import { isPushDevice, MAX_DEVICES, pushPublicKey, sendPushAlert } from "@/lib/alerts/push";
import { CHANNEL_KINDS, CHANNEL_NAMES, channelColumn, isValidWebhook, sendToChannel, type ChannelKind, type MinSeverity } from "@/lib/alerts/channels";

export interface NotificationSettings {
  email: string;
  emailAlerts: boolean;
  weeklyReport: boolean;
  /** Webhook URLs are secrets: the browser only learns whether one is saved. */
  connected: Record<ChannelKind, boolean>;
  /** Teams and Google Chat need database script 32 */
  moreChannels: boolean;
  /** What a browser needs to turn notifications on. null = not possible yet, so the choice isn't shown */
  pushKey: string | null;
  /** null = this Pulse has no Telegram bot, so the choice isn't shown */
  telegramConnected: boolean | null;
  /** Alert emails of the last 7 days that still haven't gone out */
  unsentEmails: number;
  minSeverity: MinSeverity;
}

async function currentUser() {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  return error || !data.user ? null : { supabase, user: data.user };
}

async function telegramState(userId: string): Promise<boolean | null> {
  if (!telegramConfigured()) return null;
  const { data, error } = await createAdminClient().from("telegram_links").select("user_id").eq("user_id", userId).maybeSingle();
  return error ? null : Boolean(data);
}

/** The link that opens Pulse's bot for this user. Pressing Start there connects it. */
export async function startTelegram(): Promise<{ link?: string; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { error: "Please sign in." };
  const link = await telegramConnectLink(auth.user.id, appBaseUrl());
  return link ? { link } : { error: "We couldn't reach Telegram. Try again in a minute." };
}

export async function isTelegramConnected(): Promise<boolean> {
  const auth = await currentUser();
  return auth ? Boolean(await telegramState(auth.user.id)) : false;
}

export async function disconnectTelegram(): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const { error } = await createAdminClient().from("telegram_links").delete().eq("user_id", auth.user.id);
  return error ? { success: false, error: "We couldn't disconnect it. Try again." } : { success: true };
}

/** Is this very browser already on the list? */
export async function isPushDeviceOn(endpoint: string): Promise<boolean> {
  const auth = await currentUser();
  if (!auth) return false;
  const { data } = await createAdminClient().from("push_devices").select("endpoint").eq("endpoint", String(endpoint)).eq("user_id", auth.user.id).maybeSingle();
  return Boolean(data);
}

export async function addPushDevice(device: { endpoint: string; p256dh: string; auth: string }): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  if (!isPushDevice(device)) return { success: false, error: "This browser's notifications don't work with Pulse. Try Chrome, Edge, Firefox or Safari." };
  const admin = createAdminClient();
  const { count } = await admin.from("push_devices").select("endpoint", { count: "exact", head: true }).eq("user_id", auth.user.id).neq("endpoint", device.endpoint);
  if ((count ?? 0) >= MAX_DEVICES) return { success: false, error: `You can use ${MAX_DEVICES} devices. Turn notifications off on one of them first.` };
  const { error } = await admin
    .from("push_devices")
    .upsert({ endpoint: device.endpoint, p256dh: device.p256dh, auth: device.auth, user_id: auth.user.id }, { onConflict: "endpoint" });
  return error ? { success: false, error: "We couldn't save this device. Try again." } : { success: true };
}

export async function removePushDevice(endpoint: string): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const { error } = await createAdminClient().from("push_devices").delete().eq("endpoint", String(endpoint)).eq("user_id", auth.user.id);
  return error ? { success: false, error: "We couldn't turn it off. Try again." } : { success: true };
}

export async function getNotificationSettings(): Promise<{ data?: NotificationSettings; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { error: "Please sign in." };
  const now = Date.now();
  const [unsent, prefs, channels] = await Promise.all([
    auth.supabase
      .from("alerts")
      .select("id", { count: "exact", head: true })
      .eq("user_id", auth.user.id)
      .in("email_state", ["pending", "failed"])
      .gte("created_at", new Date(now - 7 * 86_400_000).toISOString())
      .lt("created_at", new Date(now - 15 * 60_000).toISOString()),
    auth.supabase
      .from("notification_preferences")
      .select("email_enabled, weekly_report_enabled")
      .eq("user_id", auth.user.id)
      .maybeSingle(),
    createAdminClient()
      .from("notification_channels")
      .select("*")
      .eq("user_id", auth.user.id)
      .maybeSingle(),
  ]);
  const [telegramConnected, pushKey] = await Promise.all([telegramState(auth.user.id), pushPublicKey(createAdminClient())]);
  if (prefs.error || channels.error) return { error: "We couldn't load your notification settings." };
  return {
    data: {
      email: auth.user.email ?? "",
      emailAlerts: prefs.data?.email_enabled ?? true,
      weeklyReport: prefs.data?.weekly_report_enabled ?? true,
      connected: Object.fromEntries(CHANNEL_KINDS.map((k) => [k, Boolean(channels.data?.[channelColumn(k)])])) as Record<ChannelKind, boolean>,
      moreChannels: pushKey !== null,
      pushKey,
      unsentEmails: unsent.count ?? 0,
      telegramConnected,
      minSeverity: (channels.data?.min_severity as MinSeverity) ?? "low",
    },
  };
}

export async function saveNotificationSettings(input: {
  emailAlerts: boolean;
  weeklyReport: boolean;
  minSeverity: MinSeverity;
}): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  if (!["low", "medium", "high"].includes(input.minSeverity)) return { success: false, error: "Pick which alerts to send." };
  const now = new Date().toISOString();
  const [prefs, channels] = await Promise.all([
    auth.supabase.from("notification_preferences").upsert(
      {
        user_id: auth.user.id,
        email_enabled: input.emailAlerts === true,
        weekly_report_enabled: input.weeklyReport === true,
        updated_at: now,
      },
      { onConflict: "user_id" }
    ),
    createAdminClient()
      .from("notification_channels")
      .upsert({ user_id: auth.user.id, min_severity: input.minSeverity, updated_at: now }, { onConflict: "user_id" }),
  ]);
  if (prefs.error || channels.error) return { success: false, error: "We couldn't save your settings. Try again." };
  return { success: true };
}

export interface TestAlertResult {
  place: string;
  state: "ok" | "warn" | "bad" | "off";
  text: string;
}

/** Sends one harmless test everywhere this user gets alerts, and says what really happened to it. */
export async function sendTestAlert(): Promise<{ results?: TestAlertResult[]; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { error: "Please sign in." };
  if (!(await checkPublicRateLimit("test-alert", auth.user.id, 3, 10 * 60_000))) return { error: "You just sent a few tests. Wait 10 minutes and try again." };

  const admin = createAdminClient();
  const [{ data: prefs }, { data: channels }, { data: telegram }, { data: devices }] = await Promise.all([
    admin.from("notification_preferences").select("email_enabled").eq("user_id", auth.user.id).maybeSingle(),
    admin.from("notification_channels").select("*").eq("user_id", auth.user.id).maybeSingle(),
    telegramConfigured() ? admin.from("telegram_links").select("chat_id").eq("user_id", auth.user.id).maybeSingle() : Promise.resolve({ data: null }),
    admin.from("push_devices").select("endpoint").eq("user_id", auth.user.id),
  ]);
  const message = {
    title: "This is a test from Pulse",
    description: "Nothing is wrong. Real alerts will arrive just like this one.",
    severity: "low" as const,
    appName: null,
    link: `${appBaseUrl()}/dashboard/settings?tab=notifications`,
  };
  const chat = async (place: string, send: Promise<{ ok: boolean; error?: string }>): Promise<TestAlertResult> => {
    const res = await send;
    return { place, state: res.ok ? "ok" : "bad", text: res.ok ? "It arrived." : (res.error ?? "It didn't arrive.") };
  };
  const jobs: Promise<TestAlertResult>[] = [];
  if (prefs?.email_enabled === false) jobs.push(Promise.resolve({ place: "Email", state: "off", text: "Email alerts are off." }));
  else jobs.push(testEmail(auth.user.email ?? "", message));
  if (devices?.length) jobs.push(testDevices(sendPushAlert(admin, auth.user.id, message, appBaseUrl())));
  for (const kind of CHANNEL_KINDS) {
    const url = channels?.[channelColumn(kind)];
    if (!url) continue;
    const sent = chat(CHANNEL_NAMES[kind], sendToChannel(kind, url, message));
    // Teams only says that it took the message, not that it showed it
    jobs.push(kind === "teams" ? sent.then((r) => (r.state === "ok" ? { ...r, text: "Teams took it. Check that you see it in your channel." } : r)) : sent);
  }
  if (telegram) jobs.push(chat("Telegram", sendTelegramAlert(telegram.chat_id, message)));
  return { results: await Promise.all(jobs) };
}

async function testDevices(sending: Promise<{ sent: number; failed: number }>): Promise<TestAlertResult> {
  const { sent, failed } = await sending;
  const place = "Phone and computer";
  const n = (count: number) => (count === 1 ? "1 device" : `${count} devices`);
  if (!sent) return { place, state: "bad", text: "It couldn't be sent. Turn notifications off and on again on that device." };
  if (failed) return { place, state: "warn", text: `Sent to ${n(sent)}, but ${n(failed)} didn't take it.` };
  return { place, state: "ok", text: `Sent to ${n(sent)}. If nothing shows up, check that your device allows notifications from this browser.` };
}

async function testEmail(email: string, message: { title: string; description: string; link: string }): Promise<TestAlertResult> {
  const { htmlContent } = buildAlertEmail({ appName: "", appUrl: "", severity: "low", heading: message.title, intro: "", findings: [message.description], dashboardUrl: message.link });
  const sent = await sendEmail({ to: [{ email }], subject: message.title, htmlContent, textContent: `${message.title}\n\n${message.description}` });
  if (!sent.ok) return { place: "Email", state: "bad", text: "The email couldn't be sent. Pulse's email service didn't take it." };
  for (let i = 0; sent.messageId && i < 5; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const outcome = await emailOutcome(sent.messageId);
    if (outcome === "delivered") return { place: "Email", state: "ok", text: `Delivered to ${email}. If you don't see it, look in your spam folder and mark it as not spam.` };
    if (outcome === "refused") return { place: "Email", state: "bad", text: `Your mailbox refused it (${email}).` };
  }
  return { place: "Email", state: "warn", text: `Sent to ${email}, but not confirmed yet. Look in your inbox and your spam folder.` };
}

/** Sends a test message first and saves the webhook only if it arrived, so a typo never looks connected. */
export async function connectChannel(kind: ChannelKind, rawUrl: string): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  if (!CHANNEL_KINDS.includes(kind)) return { success: false, error: "Unknown channel." };
  const url = String(rawUrl ?? "").trim();
  if (!isValidWebhook(kind, url)) {
    return {
      success: false,
      error: {
        slack: "That isn't a Slack alert link. It should start with https://hooks.slack.com/services/",
        discord: "That isn't a Discord alert link. It should start with https://discord.com/api/webhooks/",
        teams: "That isn't a Teams alert link. Copy the whole link that the Workflows app in Teams gave you.",
        google: "That isn't a Google Chat alert link. It should start with https://chat.googleapis.com/v1/spaces/",
      }[kind],
    };
  }
  const test = await sendToChannel(kind, url, {
    title: "Pulse is connected",
    description: "Alerts for your apps will show up here.",
    severity: "low",
    appName: null,
    link: `${appBaseUrl()}/dashboard/settings`,
  });
  if (!test.ok) return { success: false, error: test.error };

  const { error } = await createAdminClient()
    .from("notification_channels")
    .upsert({ user_id: auth.user.id, [channelColumn(kind)]: url, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return { success: false, error: "The test message arrived, but we couldn't save the link. Try again." };
  return { success: true };
}

export async function disconnectChannel(kind: ChannelKind): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  if (!CHANNEL_KINDS.includes(kind)) return { success: false, error: "Unknown channel." };
  const { error } = await createAdminClient()
    .from("notification_channels")
    .update({ [channelColumn(kind)]: null, updated_at: new Date().toISOString() })
    .eq("user_id", auth.user.id);
  return error ? { success: false, error: "We couldn't disconnect it. Try again." } : { success: true };
}
