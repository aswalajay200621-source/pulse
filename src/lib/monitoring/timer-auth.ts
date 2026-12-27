import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The timer inside the database (supabase/timer.sql) makes its own secret. Pulse only has the
 * SHA-256 of it, in server_settings, which nobody but the server can read.
 */
export async function isDatabaseTimer(admin: SupabaseClient<any, any, any>, authHeader: string | null): Promise<boolean> {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(authHeader ?? "")?.[1];
  if (!token) return false; // the right shape first, so random visitors don't cause a lookup
  const { data } = await admin.from("server_settings").select("value").eq("key", "timer_secret_sha256").maybeSingle();
  if (!/^[0-9a-f]{64}$/.test(data?.value ?? "")) return false;
  return crypto.timingSafeEqual(crypto.createHash("sha256").update(token).digest(), Buffer.from(data!.value, "hex"));
}
