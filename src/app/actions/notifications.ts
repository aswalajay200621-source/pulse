"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { appBaseUrl } from "@/lib/alerts/create";
import { buildAlertEmail, emailOutcome, sendEmail } from "@/lib/email";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import { sendTelegramAlert, telegramConfigured, telegramConnectLink } from "@/lib/alerts/telegram";
import { isValidWebhook, sendToChannel, type ChannelKind, type MinSeverity } from "@/lib/alerts/channels";

export interface NotificationSettings {
  email: string;
  emailAlerts: boolean;
  weeklyReport: boolean;
  /** Webhook URLs are secrets: the browser only learns whether one is saved. */
  slackConnected: boolean;
  discordConnected: boolean;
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
      .select("slack_webhook_url, discord_webhook_url, min_severity")
      .eq("user_id", auth.user.id)
      .maybeSingle(),
  ]);
  if (prefs.error || channels.error) return { error: "We couldn't load your notification settings." };
  return {
    data: {
      email: auth.user.email ?? "",
      emailAlerts: prefs.data?.email_enabled ?? true,
      weeklyReport: prefs.data?.weekly_report_enabled ?? true,
      slackConnected: Boolean(channels.data?.slack_webhook_url),
      discordConnected: Boolean(channels.data?.discord_webhook_url),
      unsentEmails: unsent.count ?? 0,
      telegramConnected: await telegramState(auth.user.id),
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
  const [{ data: prefs }, { data: channels }, { data: telegram }] = await Promise.all([
    admin.from("notification_preferences").select("email_enabled").eq("user_id", auth.user.id).maybeSingle(),
    admin.from("notification_channels").select("slack_webhook_url, discord_webhook_url").eq("user_id", auth.user.id).maybeSingle(),
    telegramConfigured() ? admin.from("telegram_links").select("chat_id").eq("user_id", auth.user.id).maybeSingle() : Promise.resolve({ data: null }),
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
  if (channels?.slack_webhook_url) jobs.push(chat("Slack", sendToChannel("slack", channels.slack_webhook_url, message)));
  if (channels?.discord_webhook_url) jobs.push(chat("Discord", sendToChannel("discord", channels.discord_webhook_url, message)));
  if (telegram) jobs.push(chat("Telegram", sendTelegramAlert(telegram.chat_id, message)));
  return { results: await Promise.all(jobs) };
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
  if (kind !== "slack" && kind !== "discord") return { success: false, error: "Unknown channel." };
  const url = String(rawUrl ?? "").trim();
  if (!isValidWebhook(kind, url)) {
    return {
      success: false,
      error:
        kind === "slack"
          ? "That isn't a Slack alert link. It should start with https://hooks.slack.com/services/"
          : "That isn't a Discord alert link. It should start with https://discord.com/api/webhooks/",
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
    .upsert({ user_id: auth.user.id, [`${kind}_webhook_url`]: url, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return { success: false, error: "The test message arrived, but we couldn't save the link. Try again." };
  return { success: true };
}

export async function disconnectChannel(kind: ChannelKind): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  if (kind !== "slack" && kind !== "discord") return { success: false, error: "Unknown channel." };
  const { error } = await createAdminClient()
    .from("notification_channels")
    .update({ [`${kind}_webhook_url`]: null, updated_at: new Date().toISOString() })
    .eq("user_id", auth.user.id);
  return error ? { success: false, error: "We couldn't disconnect it. Try again." } : { success: true };
}
