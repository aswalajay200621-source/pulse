import type { SupabaseClient } from "@supabase/supabase-js";
import { judgeUpdate, SEEN_LATE_MS, WATCH_MINUTES } from "./verdict";
import { siteVersion } from "./version";

type Admin = SupabaseClient<any, any, any>;

/**
 * Compares the page Pulse just loaded with the version it saw last, and records an update.
 * `again` loads the page a second time: a site that looks different on every visit isn't an update.
 * Never throws: it must not get in the way of the uptime check.
 */
export async function noticeUpdate(
  admin: Admin,
  app: { id: string; user_id: string; url: string },
  page: { html: string; url: string },
  again: () => Promise<{ html: string; url: string } | null>
): Promise<boolean> {
  try {
    const version = siteVersion(page.html, page.url);
    if (!version) return false;
    const { data: last, error } = await admin
      .from("app_updates")
      .select("fingerprint")
      .eq("application_id", app.id)
      .order("detected_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || last?.fingerprint === version) return false;

    const row = { application_id: app.id, user_id: app.user_id, fingerprint: version };
    if (!last) {
      await admin.from("app_updates").insert({ ...row, verdict: "first" });
      return false;
    }
    const second = await again();
    if (!second || siteVersion(second.html, second.url) !== version) return false;

    await admin
      .from("app_updates")
      .update({ verdict: "replaced", decided_at: new Date().toISOString() })
      .eq("application_id", app.id)
      .eq("verdict", "checking");
    const { error: insertError } = await admin.from("app_updates").insert({ ...row, verdict: "checking" });
    if (insertError) return false;
    // Test the login on the next run instead of waiting its usual 30 minutes
    await admin.from("flow_checks").update({ last_run_at: null }).eq("application_id", app.id).eq("enabled", true);
    return true;
  } catch (err) {
    console.error("[Updates] Could not compare versions:", err instanceof Error ? err.message : "unknown");
    return false;
  }
}

/** Looks at every update Pulse is still watching, and decides when it can. */
export async function judgeRecentUpdates(admin: Admin, nowMs: number = Date.now()): Promise<number> {
  const { data, error } = await admin
    .from("app_updates")
    .select("id, application_id, detected_at")
    .eq("verdict", "checking")
    .order("detected_at", { ascending: true })
    .limit(100);
  if (error) return 0;

  const results = await Promise.allSettled(
    (data || []).map(async (u) => {
      const seen = new Date(u.detected_at).getTime();
      const from = new Date(seen - SEEN_LATE_MS).toISOString();
      const { data: flows, error: flowsError } = await admin.from("flow_checks").select("id").eq("application_id", u.application_id).eq("enabled", true);
      const flowIds = (flows || []).map((f) => f.id);
      const backend = () => admin.from("health_check_results").select("status").eq("application_id", u.application_id).order("checked_at", { ascending: false });
      const login = () => admin.from("flow_check_results").select("ok").in("flow_check_id", flowIds).order("checked_at", { ascending: false });
      const none = Promise.resolve({ data: [] as { ok: boolean }[], error: null });

      const [down, before, after, loginBefore, loginAfter, errors] = await Promise.all([
        admin.from("monitoring_incidents").select("id", { count: "exact", head: true }).eq("application_id", u.application_id).gte("started_at", from),
        backend().lt("checked_at", u.detected_at).limit(3),
        backend().gte("checked_at", u.detected_at).limit(3),
        flowIds.length ? login().lt("checked_at", u.detected_at).limit(3) : none,
        flowIds.length ? login().gte("checked_at", u.detected_at).limit(3) : none,
        admin.from("error_groups").select("id", { count: "exact", head: true }).eq("application_id", u.application_id)
          .gte("first_seen", from).not("title", "like", "PulseTestError:%").not("title", "like", "PulseVerify:%"),
      ]);
      // A lookup that failed must never end in "safe": leave it for the next run
      if (flowsError || [down, before, after, loginBefore, loginAfter, errors].some((r) => r.error)) return false;

      const result = judgeUpdate({
        siteWentDown: (down.count ?? 0) > 0,
        backend: { before: (before.data || []).map((r) => r.status === "healthy"), after: (after.data || []).map((r) => r.status === "healthy") },
        login: { before: (loginBefore.data || []).map((r) => r.ok), after: (loginAfter.data || []).map((r) => r.ok) },
        newErrors: errors.count ?? 0,
        minutesSince: (nowMs - seen) / 60_000,
      });
      if (!result) return false;
      await admin
        .from("app_updates")
        .update({ verdict: result.verdict, reasons: result.reasons, decided_at: new Date(nowMs).toISOString() })
        .eq("id", u.id)
        .eq("verdict", "checking");
      return true;
    })
  );
  return results.filter((r) => r.status === "fulfilled" && r.value).length;
}

/** For alerts: a sentence about a recent update, or nothing. Never throws: the alert itself must always go out. */
export async function recentUpdateHint(admin: Admin, applicationId: string, nowMs: number = Date.now()): Promise<string> {
  let data: { id: string }[] | null = null;
  try {
    ({ data } = await admin
      .from("app_updates")
      .select("id")
      .eq("application_id", applicationId)
      .neq("verdict", "first")
      .gte("detected_at", new Date(nowMs - 2 * WATCH_MINUTES * 60_000).toISOString())
      .limit(1));
  } catch {
    return "";
  }
  return data?.length ? " Your app was updated shortly before this. Going back to the version before it may fix the problem." : "";
}
