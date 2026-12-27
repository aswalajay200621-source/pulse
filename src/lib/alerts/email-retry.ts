import type { SupabaseClient } from "@supabase/supabase-js";
import { emailOwner } from "./notify-owner";

/** About two hours, with a run every 5 minutes. */
export const MAX_TRIES = 24;
/** Younger ones may still be on their way in another request. */
const LEAVE_ALONE_MS = 3 * 60_000;
const GIVE_UP_MS = 24 * 60 * 60_000;

/** Sends alert emails that didn't go out the first time. Runs with every monitoring run. */
export async function retryAlertEmails(admin: SupabaseClient<any, any, any>, nowMs: number = Date.now()): Promise<number> {
  const at = (ago: number) => new Date(nowMs - ago).toISOString();
  await admin.from("alerts").update({ email_state: "failed" }).eq("email_state", "pending").lt("created_at", at(GIVE_UP_MS));
  const { data, error } = await admin
    .from("alerts")
    .select("id, user_id, application_id, severity, title, description, created_at, email_tries, applications(name, url)")
    .eq("email_state", "pending")
    .lt("created_at", at(LEAVE_ALONE_MS))
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) return 0;

  const results = await Promise.allSettled(
    (data || []).map(async (a) => {
      // Claim it: two runs at once must not send it twice
      const tries = (a.email_tries ?? 0) + 1;
      const { data: claimed } = await admin.from("alerts").update({ email_tries: tries }).eq("id", a.id).eq("email_state", "pending").eq("email_tries", a.email_tries ?? 0).select("id");
      if (!claimed?.length) return false;
      const state = await emailOwner(
        admin,
        {
          user_id: a.user_id,
          severity: a.severity,
          title: a.title,
          description: `${a.description} (This email is late. It happened at ${new Date(a.created_at).toUTCString()}.)`,
          path: `/dashboard/applications/${a.application_id}?tab=alerts`,
        },
        a.applications as unknown as { name: string; url: string } | null
      );
      if (state !== "failed" || tries >= MAX_TRIES) await admin.from("alerts").update({ email_state: state }).eq("id", a.id);
      return state === "sent";
    })
  );
  return results.filter((r) => r.status === "fulfilled" && r.value).length;
}
