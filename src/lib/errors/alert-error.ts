import type { SupabaseClient } from "@supabase/supabase-js";
import { createAlert, type NewAlert } from "@/lib/alerts/create";
import { notifyOwner } from "@/lib/alerts/notify-owner";

const HOUR = 60 * 60 * 1000;

/**
 * Alert about a visitor's error. Every one is saved in Pulse (and sent to Slack / Discord), but
 * each app gets at most one error email an hour: a broken release can cause dozens at once.
 */
export async function alertError(admin: SupabaseClient<any, any, any>, alert: Omit<NewAlert, "tab">): Promise<void> {
  const full: NewAlert = { ...alert, tab: "errors", sideEffect: true };
  const [{ count, error }, { data: app }] = await Promise.all([
    admin
      .from("alerts")
      .select("id", { count: "exact", head: true })
      .eq("application_id", alert.application_id)
      .gte("created_at", new Date(Date.now() - HOUR).toISOString())
      .or("title.like.New error:*,title.like.An error came back:*,title.like.This error happened*"),
    admin.from("applications").select("name, url").eq("id", alert.application_id).maybeSingle(),
  ]);
  if (error) console.error("[Errors] Could not count recent alerts:", error.message);
  if (app && !error && !count) await notifyOwner(admin, full, app);
  else await createAlert(admin, full);
}
