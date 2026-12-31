// What each branch of the app map says. Run: node scripts/test-app-map.mjs
import path from "node:path";
import jitiPkg from "jiti";

const root = path.resolve(import.meta.dirname, "..");
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const { buildBranches, buildActivity, headline, vitality } = load("../src/lib/app-map.ts");

let passed = 0;
let failed = 0;
function check(name, ok, extra) {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra));
  }
}

const NOW = Date.parse("2026-12-22T10:00:00Z");
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const good = {
  nowMs: NOW,
  app: { id: "a", name: "Shop", url: "https://x.test", monitoring_enabled: true, health_check_enabled: true, health_check_path: "/api/health", created_at: ago(9999) },
  checks: [{ status: "online", response_time: 200, checked_at: ago(5) }],
  openIncidents: [],
  healthChecks: [{ status: "healthy", status_code: 200, error_message: null, checked_at: ago(5) }],
  openErrors: 0, latestError: null, activeKeys: 1, lastErrorAt: ago(60),
  perf: { views: 10, lcp_p75: 1800 },
  heartbeats: [{ name: "job", status: "up", last_ping_at: ago(1), expected_interval_minutes: 5, grace_minutes: 2 }],
  flows: [{ name: "login", last_status: "ok", consecutive_failures: 0 }],
  windows: [], alerts: [], unreadAlerts: 0, findings: [],
  scans: [{ id: "s", scan_status: "completed", scanned_at: ago(60), findings_count: 0 }],
  deepScans: [{ id: "d", status: "completed", started_at: ago(90), findings_count: 0 }],
  expiries: [{ category: "ssl_certificate", name: "SSL", days_remaining: 60, status: "healthy" }],
  repo: { repository_full_name: "me/shop", last_run_conclusion: "success" }, repoLinked: true, updates: [],
  protection: { connected: 6, total: 6, attention: [] },
  statusPage: { is_public: true, slug: "abc" },
};
const get = (id, over = {}) => buildBranches({ ...good, ...over }).find((b) => b.id === id);
const is = (name, id, over, state, value) => {
  const b = get(id, over);
  check(name, b.state === state && (value === undefined || b.value === value), b);
};
const app = (o) => ({ app: { ...good.app, ...o } });

const all = buildBranches(good);
check("14 branches, 7 a side, unique", all.length === 14 && all.filter((b) => b.side === "left").length === 7 && new Set(all.map((b) => b.id)).size === 14);
check("healthy app: nothing flagged", all.every((b) => b.state === "ok" || b.id === "maintenance"), all.filter((b) => b.state !== "ok"));
const life = (...states) => vitality(states.map((state, n) => ({ id: `b${n}`, state })));
check("life: all working is full", vitality(all) === 1);
check("life: nothing to judge is none", life("off", "info", "unknown") === 0 && life() === 0);
check("life: weak is half, broken is none, resting is left out", life("ok", "warn", "bad", "off") === 0.5);
check("life: a site that is down never looks lively", vitality(buildBranches({ ...good, openIncidents: [{ last_error: "Timeout", started_at: ago(3) }] })) === 0.2);
check("healthy headline", headline(all).text === "Everything looks good");

is("down", "monitoring", { openIncidents: [{ last_error: "Timeout", started_at: ago(3) }] }, "bad", "Down");
is("latest check failed", "monitoring", { checks: [{ status: "down", response_time: null, checked_at: ago(2) }] }, "bad");
is("paused", "monitoring", app({ monitoring_enabled: false }), "off", "Paused");
is("scheduler stopped is not 'ok'", "monitoring", { checks: [{ status: "online", response_time: 200, checked_at: ago(180) }] }, "warn", "Checks are late");
is("no checks on an old app", "monitoring", { checks: [] }, "warn", "No recent checks");
is("no checks on a new app", "monitoring", { ...app({ created_at: ago(5) }), checks: [] }, "info", "Starting");
check("backend 503 names the database", get("health-check", { healthChecks: [{ status: "unhealthy", status_code: 503, error_message: null, response_excerpt: '{"database":"unreachable"}', checked_at: ago(1) }] }).detail === "Your app's database is paused or down");
is("backend 503", "health-check", { healthChecks: [{ status: "unhealthy", status_code: 503, error_message: null, checked_at: ago(1) }] }, "bad", "Not working");
is("backend not set up", "health-check", app({ health_check_enabled: false }), "off");
is("open errors", "errors", { openErrors: 3, latestError: { title: "TypeError" } }, "warn", "3 to fix");
is("no key", "errors", { activeKeys: 0 }, "off", "Not set up");
const quiet = { views: 0, lcp_p75: null };
is("a key but nothing ever arrived is not 'no errors'", "errors", { lastErrorAt: null, perf: quiet }, "off", "Not connected");
is("page loads prove the script is there", "errors", { lastErrorAt: null }, "ok", "No errors");
is("a recent fixed error proves it too", "errors", { perf: quiet }, "ok", "No errors");
is("nothing for over 30 days", "errors", { lastErrorAt: ago(31 * 1440), perf: quiet }, "info", "Nothing lately");
is("couldn't tell if connected: last error", "errors", { lastErrorAt: undefined, perf: quiet }, "unknown");
is("couldn't tell if connected: page loads", "errors", { lastErrorAt: null, perf: null }, "unknown");
is("slow page", "performance", { perf: { views: 3, lcp_p75: 5200 } }, "warn", "Loads in 5.2 s");
is("no page loads", "performance", { perf: { views: 0, lcp_p75: null } }, "off");
is("missed heartbeat", "heartbeat", { heartbeats: [{ ...good.heartbeats[0], status: "down", last_ping_at: ago(60) }] }, "bad", "1 missed");
is("one failed login is a warning", "login-check", { flows: [{ name: "l", last_status: "failing", consecutive_failures: 1 }] }, "warn");
is("three failed logins is broken", "login-check", { flows: [{ name: "l", last_status: "failing", consecutive_failures: 3 }] }, "bad");
is("maintenance now", "maintenance", { windows: [{ title: "Upgrade", starts_at: ago(5), ends_at: ago(-5) }] }, "warn", "In progress");
is("maintenance later", "maintenance", { windows: [{ title: "Upgrade", starts_at: ago(-60), ends_at: ago(-90) }] }, "info", "1 planned");
is("urgent unread alert", "alerts", { unreadAlerts: 1, alerts: [{ id: "1", severity: "critical", title: "Down", is_read: false, created_at: ago(1) }] }, "bad", "1 unread");
is("critical finding", "security", { findings: [{ severity: "critical", source: "secret_scan" }] }, "bad", "1 issue");
is("deep findings stay out of the normal scan", "security", { findings: [{ severity: "high", source: "deep_scan" }] }, "ok");
is("a site setting counts for the normal scan", "security", { findings: [{ severity: "medium", source: "header_check" }] }, "warn");
is("and for a finished Deep Scan", "deep-scan", { findings: [{ severity: "medium", source: "header_check" }] }, "warn");
is("but not when no Deep Scan was run", "deep-scan", { findings: [{ severity: "medium", source: "header_check" }], deepScans: [] }, "off");
is("deep finding", "deep-scan", { findings: [{ severity: "high", source: "deep_scan" }] }, "bad");
is("never scanned is not 'no issues'", "security", { scans: [] }, "off", "Not scanned yet");
is("failed scan is not 'no issues'", "security", { scans: [{ id: "s", scan_status: "failed", scanned_at: ago(1), findings_count: 0 }] }, "warn");
is("SSL in 5 days", "expiry", { expiries: [{ category: "ssl_certificate", name: "SSL", days_remaining: 5 }] }, "bad", "5 days left");
is("expired", "expiry", { expiries: [{ category: "domain", name: "D", days_remaining: -1 }] }, "bad", "Expired");
is("build failing", "code", { repo: { repository_full_name: "me/shop", last_run_conclusion: "failure" } }, "warn", "Last update failed");
const update = (verdict, min = 60, reasons = []) => ({ updates: [{ verdict, detected_at: ago(min), reasons }] });
is("update broke something", "code", update("broken", 60, ["Your site went down"]), "bad", "Update broke it");
is("broken update wins over a failed GitHub lookup", "code", { ...update("broken"), repoLinked: null }, "bad");
is("update needs a look", "code", update("look", 60, ["1 new error appeared"]), "warn", "Check the update");
is("watching an update", "code", update("checking", 5), "info", "New update");
is("safe update, no GitHub", "code", { ...update("safe"), repoLinked: false, repo: null }, "ok", "Update is safe");
is("a safe update doesn't hide a failed build", "code", { ...update("safe"), repo: { repository_full_name: "me/shop", last_run_conclusion: "failure" } }, "warn", "Last update failed");
is("an old broken update is history", "code", update("broken", 1500), "ok");
is("first version isn't an update", "code", update("first"), "ok", "Last update OK");
is("no repo", "code", { repoLinked: false, repo: null }, "off");
is("status page off", "status-page", { statusPage: null }, "off");

// A failed query must never look like good news
const broken = buildBranches({
  ...good, checks: null, healthChecks: null, openErrors: null, perf: null, heartbeats: null, flows: null, windows: null, alerts: null,
  unreadAlerts: null, findings: null, scans: null, deepScans: null, expiries: null, repoLinked: null, protection: null, statusPage: undefined,
});
check("failed queries say so on every branch", broken.every((b) => b.state === "unknown"), broken.filter((b) => b.state !== "unknown"));
check("and in the headline", headline(broken).text === "Some checks couldn't load", headline(broken));


const activity = buildActivity({ ...good, alerts: [{ id: "1", severity: "high", title: "Newest", is_read: false, created_at: ago(1) }] });
check("activity newest first", activity.map((a) => a.branch).join() === "alerts,security,deep-scan", activity);
check("activity is limited", buildActivity({ ...good, alerts: Array.from({ length: 20 }, (_, i) => ({ id: String(i), severity: "low", title: "x", is_read: true, created_at: ago(i) })) }).length === 8);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
