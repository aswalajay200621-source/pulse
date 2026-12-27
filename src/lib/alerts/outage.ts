import type { SupabaseClient } from "@supabase/supabase-js";

type Admin = SupabaseClient<any, any, any>;

/** After this long, failed logins and errors are sent on their own again: the outage may no longer explain them. */
const FOLD_MS = 3 * 60 * 60 * 1000;

/** True while the app has an outage the owner was already told about, so its side effects needn't be sent too. */
export async function inKnownOutage(admin: Admin, applicationId: string, nowMs: number = Date.now()): Promise<boolean> {
  const since = new Date(nowMs - FOLD_MS).toISOString();
  const open = (table: string) =>
    admin.from(table).select("id", { count: "exact", head: true }).eq("application_id", applicationId).eq("status", "open").gte("started_at", since);
  const [site, backend] = await Promise.all([open("monitoring_incidents"), open("health_check_incidents")]);
  return (site.count ?? 0) + (backend.count ?? 0) > 0;
}

/** What else happened during an outage, for the "working again" message. Empty when nothing did. Never throws. */
export async function outageAftermath(admin: Admin, applicationId: string, startedAt: string): Promise<string> {
  return lookUpAftermath(admin, applicationId, startedAt).catch(() => "");
}

async function lookUpAftermath(admin: Admin, applicationId: string, startedAt: string): Promise<string> {
  const [{ count: errors }, { data: flows }] = await Promise.all([
    admin.from("error_events").select("id", { count: "exact", head: true }).eq("application_id", applicationId).gte("occurred_at", startedAt),
    admin.from("flow_checks").select("id, last_status").eq("application_id", applicationId).eq("enabled", true),
  ]);
  const ids = (flows || []).map((f) => f.id);
  const { count: failedLogins } = ids.length
    ? await admin.from("flow_check_results").select("id", { count: "exact", head: true }).in("flow_check_id", ids).eq("ok", false).gte("checked_at", startedAt)
    : { count: 0 };
  return aftermathText({ errors: errors ?? 0, loginFailed: (failedLogins ?? 0) > 0, loginStillFailing: (flows || []).some((f) => f.last_status === "failing") });
}

export function aftermathText(a: { errors: number; loginFailed: boolean; loginStillFailing: boolean }): string {
  const parts = [
    a.errors ? `${a.errors} ${a.errors === 1 ? "error" : "errors"} happened` : "",
    a.loginFailed ? "the test login failed" : "",
  ].filter(Boolean);
  const during = parts.length ? ` Meanwhile, ${parts.join(" and ")}.` : "";
  return during + (a.loginStillFailing ? " The last test login still failed. Pulse will try it again soon." : "");
}
