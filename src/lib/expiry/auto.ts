import type { SupabaseClient } from "@supabase/supabase-js";
import { emailOwner, notifyOwner } from "@/lib/alerts/notify-owner";
import type { ExpiryItemRecord } from "@/lib/supabase/types";
import {
  computeExpiryStatus,
  determineReminderThreshold,
  inspectDomainRdap,
  inspectTlsCertificate,
  type ExpiryInspectionResult,
} from "./checker";

type Admin = SupabaseClient<any, any, any>;
type App = { id: string; user_id: string; name: string; url: string };

/** Look again once a day. A little less here, so the 10-minute scheduler doesn't drift later every day. */
const RECHECK_MS = 23 * 60 * 60 * 1000;
/** Apps looked up per run. With a run every 10 minutes, that covers about 1,400 apps a day. */
const APPS_PER_RUN = 10;
const REMINDERS_PER_RUN = 100;

/** Look up one app's certificate and web address dates, save them, and remind the owner if one is close. */
export async function refreshAppExpiries(admin: Admin, app: App): Promise<void> {
  const [cert, domain] = await Promise.all([inspectTlsCertificate(app.url), inspectDomainRdap(app.url)]);
  await saveAutoItem(admin, app, "ssl_certificate", `${app.name} security certificate`, "tls_handshake", cert);
  await saveAutoItem(admin, app, "domain", `${app.name} web address`, "rdap", domain);
}

async function saveAutoItem(
  admin: Admin,
  app: App,
  category: "ssl_certificate" | "domain",
  name: string,
  source: "tls_handshake" | "rdap",
  result: ExpiryInspectionResult
) {
  const { data: existing } = await admin
    .from("expiry_items")
    .select("id, expiry_date, issuer, target_host")
    .eq("user_id", app.user_id)
    .eq("application_id", app.id)
    .eq("category", category)
    .limit(1)
    .maybeSingle();

  // A lookup that failed today must not wipe the date we already know, or its reminders would stop
  const keepOld = !result.expiryDate && !result.permanent && existing?.expiry_date && existing.target_host === app.url;
  const expiryDate: string | null = keepOld ? existing.expiry_date : result.expiryDate;
  const known = computeExpiryStatus(expiryDate);
  const now = new Date().toISOString();
  const row = {
    user_id: app.user_id,
    application_id: app.id,
    category,
    name,
    target_host: app.url,
    issuer: keepOld ? existing.issuer : result.issuer,
    expiry_date: expiryDate,
    status: keepOld ? known.status : result.status,
    days_remaining: known.daysRemaining,
    source,
    error_message: result.errorMessage,
    last_checked_at: now,
    updated_at: now,
  };
  const { data: saved } = existing
    ? await admin.from("expiry_items").update(row).eq("id", existing.id).select().single()
    : await admin.from("expiry_items").insert(row).select().single();

  // Certificates that renew themselves do it in their last 30 days, so a 30-day reminder would be a false alarm
  if (saved) await remindIfClose(admin, saved as ExpiryItemRecord, app, { skip30Days: Boolean(result.shortLived) });
}

/** One reminder at 30, 7 and 1 days and on the day itself. Returns true if one was sent now. */
export async function remindIfClose(
  admin: Admin,
  item: ExpiryItemRecord,
  app: { name: string; url: string } | null,
  opts: { skip30Days?: boolean } = {}
): Promise<boolean> {
  if (!item.expiry_date) return false;
  const { daysRemaining } = computeExpiryStatus(item.expiry_date);
  const threshold = determineReminderThreshold(daysRemaining);
  if (!threshold || daysRemaining === null || (threshold === "30d" && opts.skip30Days)) return false;

  // The unique key (item, threshold, date) means only one run can claim each reminder,
  // and a renewed item gets new reminders.
  const claim = { expiry_item_id: item.id, threshold, expiry_date_snapshot: item.expiry_date };
  const { error } = await admin.from("expiry_reminders").insert({ ...claim, user_id: item.user_id });
  if (error) return false;

  const date = new Date(item.expiry_date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const expired = threshold === "expired";
  const alert = {
    user_id: item.user_id,
    severity: (expired || threshold === "1d" ? "critical" : "medium") as "critical" | "medium",
    title: expired ? `${item.name} has expired` : `${item.name} runs out in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"}`,
    description: `${expired ? "It ran out on" : "It runs out on"} ${date}. Renew it so your app keeps working.`,
  };

  if (item.application_id) {
    const { ok } = await notifyOwner(admin, { ...alert, application_id: item.application_id, tab: "expiry" }, app ?? { name: item.name, url: "" });
    if (!ok) {
      // Not saved: give the reminder back so the next run tries again
      await admin.from("expiry_reminders").delete().eq("expiry_item_id", item.id).eq("threshold", threshold).eq("expiry_date_snapshot", item.expiry_date);
      return false;
    }
    return true;
  }
  await emailOwner(admin, { ...alert, path: "/dashboard/expiry" }, app);
  return true;
}

/** Runs with every monitoring run: refreshes dates that are a day old and sends the reminders that are due. */
export async function runDueExpiryChecks(admin: Admin): Promise<{ apps: number; reminders: number }> {
  const cutoff = new Date(Date.now() - RECHECK_MS).toISOString();

  // Apps never looked up come first, then the ones waiting longest
  const { data: fresh, error: freshError } = await admin
    .from("applications")
    .select("id, user_id, name, url, expiry_items!left(id)")
    .eq("monitoring_enabled", true)
    .eq("expiry_items.source", "tls_handshake")
    .is("expiry_items", null)
    .limit(APPS_PER_RUN);
  if (freshError) console.error("[Expiry] Lookup of new apps failed:", freshError.message);
  const apps = new Map(((fresh || []) as App[]).map((a) => [a.id, a]));

  if (apps.size < APPS_PER_RUN) {
    const { data: stale, error } = await admin
      .from("expiry_items")
      .select("id, applications!inner(id, user_id, name, url, monitoring_enabled)")
      .eq("source", "tls_handshake")
      .eq("applications.monitoring_enabled", true)
      .lt("last_checked_at", cutoff)
      .order("last_checked_at", { ascending: true })
      .limit(APPS_PER_RUN - apps.size);
    if (error) console.error("[Expiry] Lookup of due apps failed:", error.message);
    for (const row of stale || []) {
      const app = row.applications as unknown as App;
      apps.set(app.id, app);
    }
  }

  const refreshed = Promise.allSettled([...apps.values()].map((app) => refreshAppExpiries(admin, app)));

  // Reminders people typed in themselves: only the days left need updating
  const { data: manual, error: manualError } = await admin
    .from("expiry_items")
    .select("*, applications(name, url)")
    .eq("source", "manual")
    .not("expiry_date", "is", null)
    .or(`last_checked_at.is.null,last_checked_at.lt.${cutoff}`)
    .order("last_checked_at", { ascending: true, nullsFirst: true })
    .limit(REMINDERS_PER_RUN);
  if (manualError) console.error("[Expiry] Lookup of reminders failed:", manualError.message);

  let reminders = 0;
  const items = manual || [];
  for (let i = 0; i < items.length; i += 10) {
    const sent = await Promise.allSettled(
      items.slice(i, i + 10).map(async (row) => {
        const { applications: app, ...item } = row;
        const { status, daysRemaining } = computeExpiryStatus(item.expiry_date);
        const done = await remindIfClose(admin, item as ExpiryItemRecord, app);
        await admin
          .from("expiry_items")
          .update({ status, days_remaining: daysRemaining, last_checked_at: new Date().toISOString() })
          .eq("id", item.id);
        return done;
      })
    );
    reminders += sent.filter((r) => r.status === "fulfilled" && r.value).length;
  }

  for (const r of await refreshed) if (r.status === "rejected") console.error("[Expiry] Check failed:", r.reason);
  return { apps: apps.size, reminders };
}

