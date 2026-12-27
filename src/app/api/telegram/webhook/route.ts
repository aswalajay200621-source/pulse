import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { readConnectCode, sendTelegramText, telegramConfigured, webhookSecret } from "@/lib/alerts/telegram";

export const dynamic = "force-dynamic";

/** Telegram calls this when someone writes to Pulse's bot: "/start <code>" connects, "/stop" disconnects. */
export async function POST(request: NextRequest) {
  if (!telegramConfigured()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const given = Buffer.from(request.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const expected = Buffer.from(webhookSecret());
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const message = (await request.json().catch(() => null))?.message;
  const chatId = message?.chat?.id;
  // Private chats only: in a group, everyone would see the alerts
  if (typeof chatId !== "number" || message.chat.type !== "private" || typeof message.text !== "string") return NextResponse.json({ ok: true });

  const admin = createAdminClient();
  const [command, code] = message.text.trim().split(/\s+/);
  if (command === "/stop") {
    const { error } = await admin.from("telegram_links").delete().eq("chat_id", chatId);
    await sendTelegramText(chatId, error ? "That didn't work. Please try again." : "Pulse alerts are off here. You can turn them on again in Pulse, under Settings.");
  } else if (command === "/start" && code) {
    const userId = readConnectCode(code);
    const { error } = userId
      ? await admin.from("telegram_links").upsert({ user_id: userId, chat_id: chatId, connected_at: new Date().toISOString() }, { onConflict: "user_id" })
      : { error: true };
    await sendTelegramText(chatId, error ? "This link is too old. Go back to Pulse and press Connect Telegram again." : "✅ Connected. Pulse will tell you here when something breaks. Send /stop to turn it off.");
  } else {
    await sendTelegramText(chatId, "Hi! To get alerts here, open Pulse, go to Settings and press Connect Telegram.");
  }
  return NextResponse.json({ ok: true });
}
