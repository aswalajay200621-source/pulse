import { heartbeatState } from "@/lib/monitoring/heartbeat-state";
import { calculateMonitoringStats } from "@/lib/monitoring/stats";
import { explainBackendFailure, plainMessage, severityLabel } from "@/lib/plain-words";
import type { ApplicationRecord, MonitoringCheckRecord } from "@/lib/supabase/types";

/**
 * Turns an app's raw rows into the branches of its map. No database access here.
 *
 * ok = working, warn = look at this, bad = broken now, off = not set up or paused,
 * info = nothing to judge (e.g. no maintenance planned), unknown = couldn't be loaded.
 */
export type BranchState = "ok" | "warn" | "bad" | "off" | "info" | "unknown";

export type BranchId =
  | "monitoring" | "health-check" | "performance" | "errors" | "heartbeat" | "login-check" | "maintenance"
  | "alerts" | "security" | "deep-scan" | "expiry" | "code" | "protection" | "status-page";

export interface MapBranch {
  id: BranchId;
  label: string;
  side: "left" | "right";
  state: BranchState;
  /** The one thing to read, e.g. "99.8% up" */
  value: string;
  detail: string;
  /** What the small popup lists. Empty when there is nothing to add to `detail`. */
  facts: MapFact[];
  items: MapItem[];
}

/** `at` is a timestamp the browser formats, so it uses the reader's time zone. */
export interface MapFact {
  label: string;
  value?: string;
  at?: string;
}

export interface MapItem {
  text: string;
  note?: string;
  at?: string;
  tone: "bad" | "warn" | "ok" | "info";
}

export interface MapActivity {
  id: string;
  at: string;
  text: string;
  tone: "bad" | "warn" | "ok" | "info";
  branch: BranchId;
}

/** null means that query failed: the branch says so instead of claiming all is well. */
export interface AppMapInput {
  app: ApplicationRecord;
  checks: MonitoringCheckRecord[] | null;
  openIncidents: { last_error: string | null; started_at: string }[] | null;
  healthChecks: { status: string; status_code: number | null; error_message: string | null; response_excerpt?: string | null; checked_at: string }[] | null;
  openErrors: number | null;
  latestError: { title: string } | null;
  activeKeys: number | null;
  perf: { views: number; lcp_p75: number | null } | null;
  heartbeats: { name: string; status: string; last_ping_at: string | null; expected_interval_minutes: number; grace_minutes: number }[] | null;
  flows: { name: string; last_status: string | null; consecutive_failures: number }[] | null;
  windows: { title: string; starts_at: string; ends_at: string }[] | null;
  alerts: { id: string; severity: string; title: string; is_read: boolean; created_at: string }[] | null;
  unreadAlerts: number | null;
  findings: { severity: string; source: string | null; title?: string }[] | null;
  scans: { id: string; scan_status: string; scanned_at: string; findings_count: number | null }[] | null;
  deepScans: { id: string; status: string; started_at: string; findings_count: number | null }[] | null;
  expiries: { category: string; name: string; days_remaining: number | null; status: string }[] | null;
  repo: { repository_full_name: string | null; last_run_conclusion: string | null } | null;
  repoLinked: boolean | null;
  protection: { connected: number; total: number; attention: string[] } | null;
  statusPage: { is_public: boolean; slug: string } | null | undefined;
  nowMs?: number;
}

const STALE_MS = 60 * 60_000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);

type Summary = Pick<MapBranch, "state" | "value" | "detail">;
const s = (state: BranchState, value: string, detail: string): Summary => ({ state, value, detail });
const plain = (text?: string | null) => (text ? plainMessage(text) : null);
const FAILED = s("unknown", "Couldn't load", "Refresh to try again");

function monitoring(i: AppMapInput, now: number): Summary {
  if (!i.app.monitoring_enabled) return s("off", "Paused", "Resume to check your site again");
  if (!i.checks || !i.openIncidents) return FAILED;
  const st = calculateMonitoringStats(i.checks, "24h", now);
  if (i.openIncidents.length) return s("bad", "Down", plain(i.openIncidents[0].last_error) || "Your site is not responding");
  const last = st.latestCheck;
  if (!last) {
    return now - new Date(i.app.created_at).getTime() < STALE_MS
      ? s("info", "Starting", "The first check runs soon")
      : s("warn", "No recent checks", "Nothing has been checked in 24 hours");
  }
  if (last.status === "down") return s("bad", "Not responding", plain(last.error_message) || "The latest check failed");
  if (now - new Date(last.checked_at).getTime() > STALE_MS) return s("warn", "Checks are late", "No check in the last hour");
  const speed = st.avgResponseTime != null ? `Answers in ${ms(st.avgResponseTime)} on average` : "Your site is responding";
  return s(last.status === "degraded" ? "warn" : "ok", `${st.uptimePercentage}% up`, last.status === "degraded" ? "Responding, but slowly" : speed);
}

function healthCheck(i: AppMapInput): Summary {
  if (!i.app.health_check_enabled || !i.app.health_check_path) return s("off", "Not set up", "Checks the part behind your pages");
  if (!i.app.monitoring_enabled) return s("off", "Paused", "Runs again when you resume the app");
  if (!i.healthChecks) return FAILED;
  const last = i.healthChecks[0];
  if (!last) return s("info", "Starting", "The first check runs soon");
  if (last.status === "healthy") return s("ok", "Working", "Your backend answers normally");
  return s("bad", "Not working", explainBackendFailure(last.status_code, last.response_excerpt) || plain(last.error_message) || "No answer");
}

function errors(i: AppMapInput): Summary {
  if (i.openErrors == null || i.activeKeys == null) return FAILED;
  if (i.openErrors > 0) return s("warn", `${i.openErrors} to fix`, i.latestError?.title || "Errors your users hit");
  if (i.activeKeys === 0) return s("off", "Not set up", "Shows errors your users run into");
  return s("ok", "No errors", "Watching for new ones");
}

function performance(i: AppMapInput): Summary {
  if (!i.perf) return FAILED;
  if (i.perf.views === 0) return s("off", "No data", "Needs the Pulse script on your site");
  const views = `${plural(i.perf.views, "page load")} in 7 days`;
  const lcp = i.perf.lcp_p75;
  if (lcp == null) return s("info", plural(i.perf.views, "page load"), "In the last 7 days");
  // Google's limits for Largest Contentful Paint: good up to 2.5 s, poor above 4 s
  return s(lcp <= 2500 ? "ok" : "warn", `Loads in ${ms(lcp)}`, lcp <= 2500 ? views : lcp > 4000 ? "Slow for visitors" : "Could be faster");
}

function heartbeats(i: AppMapInput, now: number): Summary {
  if (!i.heartbeats) return FAILED;
  if (!i.heartbeats.length) return s("off", "Not set up", "Tells you when a scheduled job stops");
  const states = i.heartbeats.map((h) => ({ name: h.name, state: heartbeatState(h, now) }));
  const missed = states.filter((h) => h.state === "missed");
  if (missed.length) return s("bad", `${missed.length} missed`, missed.map((h) => h.name).join(", "));
  const late = states.filter((h) => h.state === "late");
  if (late.length) return s("warn", `${late.length} late`, late.map((h) => h.name).join(", "));
  const healthy = states.filter((h) => h.state === "healthy").length;
  if (healthy) return s("ok", `${healthy} of ${states.length} on time`, "Jobs are running on time");
  return states.every((h) => h.state === "paused") ? s("off", "Paused", plural(states.length, "job")) : s("info", "Waiting", "No job has checked in yet");
}

function loginCheck(i: AppMapInput): Summary {
  if (!i.flows) return FAILED;
  if (!i.flows.length) return s("off", "Not set up", "Tests that people can sign in");
  const failing = i.flows.filter((f) => f.last_status === "failing");
  // One failure can be a blip; three in a row is when Pulse alerts
  if (failing.length) return s(failing.some((f) => f.consecutive_failures >= 3) ? "bad" : "warn", "Not working", failing.map((f) => f.name).join(", "));
  return i.flows.some((f) => f.last_status === "ok") ? s("ok", "Working", "The test account can sign in") : s("info", "Waiting", "The first test runs soon");
}

function maintenance(i: AppMapInput, now: number): Summary {
  if (!i.windows) return FAILED;
  const active = i.windows.find((w) => new Date(w.starts_at).getTime() <= now && new Date(w.ends_at).getTime() > now);
  if (active) return s("warn", "In progress", `${active.title}. Checks are paused`);
  const next = i.windows.filter((w) => new Date(w.starts_at).getTime() > now).length;
  return next ? s("info", `${next} planned`, i.windows[0].title) : s("info", "None planned", "Pause checks during planned work");
}

function alerts(i: AppMapInput): Summary {
  if (!i.alerts || i.unreadAlerts == null) return FAILED;
  if (i.unreadAlerts === 0) return s("ok", "All read", i.alerts.length ? plain(i.alerts[0].title)! : "Nothing has gone wrong yet");
  const unread = i.alerts.filter((a) => !a.is_read);
  const urgent = unread.some((a) => a.severity === "critical" || a.severity === "high");
  return s(urgent ? "bad" : "warn", `${i.unreadAlerts} unread`, plain(unread[0]?.title) || "Open to read them");
}

/** "2 critical, 1 high" for a list of findings, worst first. */
function severities(list: { severity: string }[]): string {
  return ["critical", "high", "medium", "low"]
    .map((k) => [list.filter((f) => f.severity === k).length, k] as const)
    .filter(([n]) => n > 0)
    .map(([n, k]) => `${n} ${severityLabel(k).toLowerCase()}`)
    .join(", ");
}

function findingsSummary(list: { severity: string }[], cleanDetail: string): Summary {
  if (!list.length) return s("ok", "No issues", cleanDetail);
  const serious = list.some((f) => f.severity === "critical" || f.severity === "high");
  return s(serious ? "bad" : "warn", plural(list.length, "issue"), severities(list));
}

function security(i: AppMapInput): Summary {
  if (!i.findings || !i.scans) return FAILED;
  const list = i.findings.filter((f) => f.source !== "deep_scan");
  if (!i.scans.length && !list.length) return s("off", "Not scanned yet", "Looks for leaked passwords and weak spots");
  if (i.scans[0]?.scan_status === "failed" && !list.length) return s("warn", "Last scan failed", "Run it again");
  return findingsSummary(list, "Nothing found in the last scan");
}

function deepScan(i: AppMapInput): Summary {
  if (!i.findings || !i.deepScans) return FAILED;
  const list = i.findings.filter((f) => f.source === "deep_scan");
  const last = i.deepScans[0];
  if (last?.status === "running") return s("info", "Running", "Results appear here when it finishes");
  if (!last && !list.length) return s("off", "Not run", "A deeper look for files and data left open");
  if (last?.status === "failed" && !list.length) return s("warn", "Last scan failed", "Run it again");
  return findingsSummary(list, "Nothing found in the last scan");
}

function expiry(i: AppMapInput): Summary {
  if (!i.expiries) return FAILED;
  const dated = i.expiries.filter((e) => e.days_remaining != null).sort((a, b) => a.days_remaining! - b.days_remaining!);
  if (!dated.length) return s("off", "Unchecked", "Certificate and web address dates");
  const first = dated[0];
  const what = first.category === "ssl_certificate" ? "Security certificate" : first.category === "domain" ? "Web address" : first.name;
  const days = first.days_remaining!;
  if (days < 0) return s("bad", "Expired", what);
  return s(days <= 7 ? "bad" : days <= 30 ? "warn" : "ok", `${plural(days, "day")} left`, `${what} expires first`);
}

function code(i: AppMapInput): Summary {
  if (i.repoLinked == null) return FAILED;
  if (!i.repoLinked) return s("off", "Not connected", "Finds passwords left in your code");
  const run = i.repo?.last_run_conclusion;
  const name = i.repo?.repository_full_name || "GitHub project";
  if (run && ["failure", "cancelled", "timed_out"].includes(run)) return s("warn", "Last update failed", name);
  return s("ok", run === "success" ? "Last update OK" : "Connected", name);
}

function protection(i: AppMapInput): Summary {
  if (!i.protection) return FAILED;
  const { connected, total, attention } = i.protection;
  if (attention.length) return s("warn", `${connected}/${total} on`, `Check: ${attention.join(", ")}`);
  return s(connected === total ? "ok" : "info", `${connected}/${total} on`, connected === total ? "Every level is connected" : "Add levels to catch more");
}

function statusPage(i: AppMapInput): Summary {
  if (i.statusPage === undefined) return FAILED;
  return i.statusPage?.is_public ? s("ok", "Public", `/status/${i.statusPage.slug}`) : s("off", "Off", "Show users your app is working");
}

const ITEMS = 3;
const SEVERITY_ORDER = ["critical", "high", "medium", "low"];
const severityTone = (severity: string): MapItem["tone"] =>
  severity === "critical" || severity === "high" ? "bad" : severity === "medium" ? "warn" : "info";

function findingItems(list: { severity: string; title?: string }[]): MapItem[] {
  const rank = (x: string) => (SEVERITY_ORDER.includes(x) ? SEVERITY_ORDER.indexOf(x) : SEVERITY_ORDER.length);
  return [...list]
    .sort((a, b) => rank(a.severity) - rank(b.severity))
    .slice(0, ITEMS)
    .map((f) => ({ text: f.title || "Something to check", note: severityLabel(f.severity).toLowerCase(), tone: severityTone(f.severity) }));
}

/** The lines inside a branch's popup. A failed query adds nothing: the branch already says it couldn't load. */
function details(id: BranchId, i: AppMapInput, now: number): { facts?: MapFact[]; items?: MapItem[] } {
  switch (id) {
    case "monitoring": {
      if (!i.checks?.length) return {};
      const st = calculateMonitoringStats(i.checks, "24h", now);
      return {
        facts: [
          { label: "Last check", at: i.checks[0].checked_at },
          ...(st.avgResponseTime != null ? [{ label: "Average response", value: ms(st.avgResponseTime) }] : []),
          { label: "Failed checks, 24 h", value: `${i.checks.filter((c) => c.status === "down").length} of ${i.checks.length}` },
        ],
      };
    }
    case "health-check": {
      const last = i.healthChecks?.[0];
      if (!last || !i.app.health_check_enabled) return {};
      return {
        facts: [
          { label: "Last check", at: last.checked_at },
        ],
      };
    }
    case "errors":
      if (i.openErrors == null || i.activeKeys == null) return {};
      return { facts: [{ label: "Errors to fix", value: String(i.openErrors) }, { label: "Keys in use", value: String(i.activeKeys) }] };
    case "performance":
      if (!i.perf?.views) return {};
      return {
        facts: [
          { label: "Page loads, 7 days", value: String(i.perf.views) },
          ...(i.perf.lcp_p75 != null ? [{ label: "Main content shows in", value: ms(i.perf.lcp_p75) }] : []),
        ],
      };
    case "heartbeat": {
      const tone = { missed: "bad", late: "warn", healthy: "ok" } as Record<string, MapItem["tone"]>;
      const order = ["missed", "late"];
      const rank = (state: string) => (order.includes(state) ? order.indexOf(state) : order.length);
      return {
        items: (i.heartbeats || [])
          .map((h) => ({ h, state: heartbeatState(h, now) as string }))
          .sort((a, b) => rank(a.state) - rank(b.state))
          .slice(0, ITEMS)
          .map(({ h, state }) => ({ text: h.name, note: h.last_ping_at ? "last ran" : "hasn't run yet", at: h.last_ping_at ?? undefined, tone: tone[state] ?? "info" })),
      };
    }
    case "login-check":
      return {
        items: (i.flows || []).slice(0, ITEMS).map((f) => ({
          text: f.name,
          note: f.last_status === "failing" ? `failed ${plural(f.consecutive_failures, "time")} in a row` : f.last_status === "ok" ? "working" : "waiting",
          tone: f.last_status === "failing" ? (f.consecutive_failures >= 3 ? "bad" : "warn") : f.last_status === "ok" ? "ok" : "info",
        })),
      };
    case "maintenance":
      return { items: (i.windows || []).slice(0, ITEMS).map((w) => ({ text: w.title, at: w.starts_at, tone: new Date(w.starts_at).getTime() <= now ? "warn" : "info" })) };
    case "alerts": {
      const unread = (i.alerts || []).filter((a) => !a.is_read);
      const list = unread.length ? unread : i.alerts || [];
      return { items: list.slice(0, ITEMS).map((a) => ({ text: plainMessage(a.title), at: a.created_at, tone: severityTone(a.severity) })) };
    }
    case "security":
      return {
        facts: i.scans?.[0] ? [{ label: "Last scan", at: i.scans[0].scanned_at }] : [],
        items: findingItems((i.findings || []).filter((f) => f.source !== "deep_scan")),
      };
    case "deep-scan":
      return {
        facts: i.deepScans?.[0] ? [{ label: "Last scan", at: i.deepScans[0].started_at }] : [],
        items: findingItems((i.findings || []).filter((f) => f.source === "deep_scan")),
      };
    case "expiry":
      return {
        items: (i.expiries || [])
          .filter((e) => e.days_remaining != null)
          .sort((a, b) => a.days_remaining! - b.days_remaining!)
          .slice(0, ITEMS)
          .map((e) => ({
            text: e.category === "ssl_certificate" ? "Security certificate" : e.category === "domain" ? "Web address" : e.name,
            note: e.days_remaining! < 0 ? "expired" : `${plural(e.days_remaining!, "day")} left`,
            tone: e.days_remaining! <= 7 ? "bad" : e.days_remaining! <= 30 ? "warn" : "ok",
          })),
      };
    case "code":
      return i.repoLinked && i.repo?.last_run_conclusion ? { facts: [{ label: "Last code update", value: ({ success: "OK", failure: "Failed", cancelled: "Cancelled", timed_out: "Took too long" } as Record<string, string>)[i.repo.last_run_conclusion] ?? i.repo.last_run_conclusion.replace(/_/g, " ") }] } : {};
    default:
      return {}; // protection and status page: value and detail already say it all
  }
}

export function buildBranches(i: AppMapInput): MapBranch[] {
  const now = i.nowMs ?? Date.now();
  const b = (id: BranchId, label: string, side: "left" | "right", sum: Summary): MapBranch => {
    const more = sum.state === "unknown" ? {} : details(id, i, now);
    return { id, label, side, ...sum, facts: more.facts ?? [], items: more.items ?? [] };
  };
  return [
    b("monitoring", "Monitoring", "left", monitoring(i, now)),
    b("health-check", "Backend & database", "left", healthCheck(i)),
    b("errors", "Errors", "left", errors(i)),
    b("performance", "Performance", "left", performance(i)),
    b("heartbeat", "Scheduled jobs", "left", heartbeats(i, now)),
    b("login-check", "Login check", "left", loginCheck(i)),
    b("maintenance", "Maintenance", "left", maintenance(i, now)),
    b("alerts", "Alerts", "right", alerts(i)),
    b("security", "Security scan", "right", security(i)),
    b("deep-scan", "Deep Scan", "right", deepScan(i)),
    b("expiry", "Expiry dates", "right", expiry(i)),
    b("code", "Code", "right", code(i)),
    b("protection", "Protection levels", "right", protection(i)),
    b("status-page", "Status page", "right", statusPage(i)),
  ];
}

export function buildActivity(i: AppMapInput, limit = 8): MapActivity[] {
  const scanText = (label: string, status: string, n: number | null) =>
    status === "completed" ? `${label} finished: ${n ? plural(n, "issue") : "no issues"}` : status === "failed" ? `${label} failed` : `${label} started`;
  const scanTone = (status: string, n: number | null): MapActivity["tone"] =>
    status === "failed" || (status === "completed" && n) ? "warn" : status === "completed" ? "ok" : "info";

  return [
    ...(i.alerts || []).map((a): MapActivity => ({
      id: `alert-${a.id}`,
      at: a.created_at,
      text: plainMessage(a.title),
      tone: a.severity === "critical" || a.severity === "high" ? "bad" : a.severity === "medium" ? "warn" : "info",
      branch: "alerts",
    })),
    ...(i.scans || []).map((x): MapActivity => ({
      id: `scan-${x.id}`,
      at: x.scanned_at,
      text: scanText("Security scan", x.scan_status, x.findings_count),
      tone: scanTone(x.scan_status, x.findings_count),
      branch: "security",
    })),
    ...(i.deepScans || []).map((x): MapActivity => ({
      id: `deep-${x.id}`,
      at: x.started_at,
      text: scanText("Deep Scan", x.status, x.findings_count),
      tone: scanTone(x.status, x.findings_count),
      branch: "deep-scan",
    })),
  ]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, limit);
}

/** One sentence for the centre of the map. */
export function headline(branches: MapBranch[]): { state: BranchState; text: string } {
  const by = (state: BranchState) => branches.filter((b) => b.state === state);
  const monitor = branches.find((b) => b.id === "monitoring");
  if (monitor?.state === "bad") return { state: "bad", text: "Your site is down" };
  const bad = by("bad").length;
  const warn = by("warn").length;
  if (bad) return { state: "bad", text: `${plural(bad, "problem")} to fix${warn ? `, ${warn} to check` : ""}` };
  if (warn) return { state: "warn", text: `${plural(warn, "thing")} to check` };
  if (monitor?.state === "off") return { state: "off", text: "Monitoring is paused" };
  if (by("unknown").length) return { state: "unknown", text: "Some checks couldn't load" };
  return monitor?.state === "ok" ? { state: "ok", text: "Everything looks good" } : { state: "info", text: "Getting started" };
}
