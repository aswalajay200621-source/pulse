import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyOwner } from "@/lib/alerts/notify-owner";
import { recentUpdateHint } from "@/lib/updates/track";
import { formatMinutes } from "./heartbeats";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Pulse's own checks run every 5 minutes: this holds about 7 of them */
const CHECKS_WINDOW_MS = 34 * MINUTE;
const MIN_SLOW_CHECKS = 5;
const VISITS_WINDOW_MS = 6 * HOUR;
const MIN_VISITS = 10;
/** Google calls a page poor when its main part shows after 4 seconds */
const PAGE_LIMIT_MS = 4000;
const DATA_LIMIT_MS = 3000;
/** An app that keeps going slow and fast again is mentioned once a day */
const QUIET_MS = 24 * HOUR;

export interface SlowSpot {
  application_id: string;
  user_id: string;
  name: string;
  url: string;
  kind: "site" | "page" | "data";
  target: string;
  samples: number;
  slow: number;
  failed: number;
  last_slow: boolean | null;
  typical_ms: number | null;
}

interface Spell {
  id: string;
  application_id: string;
  user_id: string;
  kind: "site" | "visitors";
  targets: string[];
  notified: boolean;
  started_at: string;
  resolved_at: string | null;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1).replace(/\.0$/, "")} seconds`;
const key = (s: Pick<SlowSpot, "kind" | "target">) => `${s.kind} ${s.target}`;
const isSlowSpot = (s: SlowSpot) => (s.typical_ms ?? 0) > (s.kind === "page" ? PAGE_LIMIT_MS : DATA_LIMIT_MS);

export function siteVerdict(site: SlowSpot | undefined): "slow" | "fast" | "unclear" {
  // While checks fail it's an outage, which has its own alert
  if (!site || site.failed > 0 || site.samples < MIN_SLOW_CHECKS) return "unclear";
  if (site.slow >= MIN_SLOW_CHECKS && site.last_slow) return "slow";
  return site.slow === 0 ? "fast" : "unclear";
}

/** Fast only when every page the owner was told about was visited enough and is quick now. */
export function visitorsVerdict(spots: SlowSpot[], toldAbout: string[] = []): "slow" | "fast" | "unclear" {
  if (spots.some(isSlowSpot)) return "slow";
  const measured = new Set(spots.map(key));
  return toldAbout.length > 0 && toldAbout.every((t) => measured.has(t)) ? "fast" : "unclear";
}

function describeSpot(s: SlowSpot): string {
  const what = s.kind === "data" ? `Loading data from "${s.target.replace(/^\S+ /, "")}"` : s.target === "/" ? "The home page" : `The page "${s.target}"`;
  return `${what}: 1 in 4 visits waited ${seconds(s.typical_ms ?? 0)} or more.`;
}

/**
 * One alert when an app gets slow and one when it's fast again, both for Pulse's own checks ("site")
 * and for real visits ("visitors", needs the Pulse script). Returns how many alerts were sent.
 */
export async function checkSlowApps(admin: SupabaseClient<any, any, any>, maintenance: Set<string>, nowMs: number = Date.now()): Promise<number> {
  const ago = (ms: number) => new Date(nowMs - ms).toISOString();
  const { data: rows, error } = await admin
    .from("slow_spells")
    .select("id, application_id, user_id, kind, targets, notified, started_at, resolved_at")
    .or(`resolved_at.is.null,resolved_at.gte.${ago(QUIET_MS)}`)
    .order("started_at", { ascending: false })
    .limit(1000);
  if (error) {
    console.error("[Slow] Lookup failed:", error.message);
    return 0;
  }
  const spells = (rows || []) as Spell[];
  const open = spells.filter((s) => !s.resolved_at);

  const { data: found, error: spotsError } = await admin.rpc("slow_spots", {
    p_open: [...new Set(open.map((s) => s.application_id))],
    p_checks_since: ago(CHECKS_WINDOW_MS),
    p_visits_since: ago(VISITS_WINDOW_MS),
    p_min_slow_checks: MIN_SLOW_CHECKS,
    p_min_visits: MIN_VISITS,
    p_page_ms: PAGE_LIMIT_MS,
    p_data_ms: DATA_LIMIT_MS,
  });
  if (spotsError) {
    console.error("[Slow] Measuring failed:", spotsError.message);
    return 0;
  }

  const byApp = new Map<string, SlowSpot[]>();
  for (const s of (found || []) as SlowSpot[]) byApp.set(s.application_id, [...(byApp.get(s.application_id) ?? []), s]);
  for (const s of open) if (!byApp.has(s.application_id)) byApp.set(s.application_id, []);

  const jobs = [...byApp].map(([appId, spots]) => async () => {
    const mine = spells.filter((s) => s.application_id === appId);
    const owner = spots[0]?.user_id ?? mine[0]?.user_id;
    if (maintenance.has(`${appId}:${owner}`)) return 0;
    let sent = 0;
    for (const kind of ["site", "visitors"] as const) {
      const spell = mine.find((s) => s.kind === kind && !s.resolved_at);
      const relevant = spots.filter((s) => (s.kind === "site") === (kind === "site"));
      const verdict = kind === "site" ? siteVerdict(relevant[0]) : visitorsVerdict(relevant, spell?.targets);
      if (spell) {
        if (verdict === "fast") sent += await endSpell(admin, spell, relevant, nowMs);
        // Nobody visits any more, or checks are paused: stop waiting, without claiming it's fast
        else if (verdict === "unclear" && nowMs - Date.parse(spell.started_at) > QUIET_MS) await close(admin, spell.id, nowMs);
        continue;
      }
      if (verdict !== "slow") continue;
      // A slow site makes every page slow, and visits from that time still count for hours: one alert is enough
      if (kind === "visitors" && (siteVerdict(spots.find((s) => s.kind === "site")) === "slow" || mine.some((s) => s.kind === "site" && (!s.resolved_at || nowMs - Date.parse(s.resolved_at) < VISITS_WINDOW_MS)))) continue;
      sent += await startSpell(admin, kind, relevant, !mine.some((s) => s.kind === kind && s.notified), nowMs);
    }
    return sent;
  });

  let total = 0;
  for (let i = 0; i < jobs.length; i += 10) {
    for (const r of await Promise.allSettled(jobs.slice(i, i + 10).map((job) => job()))) {
      if (r.status === "fulfilled") total += r.value;
      else console.error("[Slow] Failed for one app:", r.reason instanceof Error ? r.reason.message : "unknown");
    }
  }
  return total;
}

async function startSpell(admin: SupabaseClient<any, any, any>, kind: Spell["kind"], spots: SlowSpot[], notify: boolean, nowMs: number): Promise<number> {
  const app = spots[0];
  const worst = kind === "site" ? [] : spots.filter(isSlowSpot).slice(0, 3);
  // Claim it first: fails if another run got here before us
  const { data: spell, error } = await admin
    .from("slow_spells")
    .insert({ application_id: app.application_id, user_id: app.user_id, kind, targets: worst.map(key), notified: notify, started_at: new Date(nowMs).toISOString() })
    .select("id")
    .single();
  if (error || !notify) return 0;

  const hint = await recentUpdateHint(admin, app.application_id).catch(() => "");
  const base = { user_id: app.user_id, application_id: app.application_id, severity: "medium" as const, sideEffect: true };
  const { ok } = await notifyOwner(
    admin,
    kind === "site"
      ? {
          ...base,
          title: `${app.name} is slow`,
          description: `Your site works, but it took about ${seconds(app.typical_ms ?? 0)} to answer in most checks over the last half hour. Visitors may give up waiting. What to do: check whether your hosting or database is overloaded or on a very small plan.${hint}`,
          tab: "monitoring",
        }
      : {
          ...base,
          title: `${app.name} loads slowly for visitors`,
          description: `${worst.map(describeSpot).join(" ")} This is from real visits in the last 6 hours. What to do: large pictures and slow database requests are the usual causes.${hint}`,
          tab: "performance",
        },
    app
  );
  // Not saved: forget it, so the next run tries again
  if (!ok) await admin.from("slow_spells").delete().eq("id", spell.id);
  return ok ? 1 : 0;
}

async function close(admin: SupabaseClient<any, any, any>, id: string, nowMs: number): Promise<boolean> {
  const { data } = await admin.from("slow_spells").update({ resolved_at: new Date(nowMs).toISOString() }).eq("id", id).is("resolved_at", null).select("id");
  return Boolean(data?.length);
}

async function endSpell(admin: SupabaseClient<any, any, any>, spell: Spell, spots: SlowSpot[], nowMs: number): Promise<number> {
  if (!(await close(admin, spell.id, nowMs)) || !spell.notified) return 0;
  const app = spots[0];
  const lasted = formatMinutes((nowMs - Date.parse(spell.started_at)) / MINUTE);
  const site = spell.kind === "site";
  const { ok } = await notifyOwner(
    admin,
    {
      user_id: app.user_id,
      application_id: app.application_id,
      severity: "low",
      title: site ? `${app.name} is fast again` : `${app.name} loads fast again for visitors`,
      description: site
        ? `Your site answers in about ${seconds(app.typical_ms ?? 0)} now. Pulse told you it was slow ${lasted} ago.`
        : `The pages Pulse warned you about load normally again. Pulse told you they were slow ${lasted} ago.`,
      tab: site ? "monitoring" : "performance",
    },
    app
  );
  if (!ok) await admin.from("slow_spells").update({ resolved_at: null }).eq("id", spell.id);
  return ok ? 1 : 0;
}
