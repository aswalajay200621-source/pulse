// Missed-heartbeat and failing-login alerts. Run: node scripts/test-heartbeat-flow-alerts.mjs
// Runs the real code against an in-memory database. fetch and DNS are replaced: nothing leaves.
import path from "node:path";
import crypto from "node:crypto";
import dns from "node:dns";
import jitiPkg from "jiti";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
process.env.BREVO_API_KEY = "test-only";
process.env.FLOW_CHECK_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
process.env.NEXT_PUBLIC_APP_URL = "https://pulse.test";
const pub = [{ address: "93.184.216.34", family: 4 }];
dns.promises.lookup = async (_h, o) => (o?.all ? pub : pub[0]);
dns.promises.resolve4 = async () => [pub[0].address];
dns.promises.resolve6 = async () => [];
dns.lookup = (_h, o, cb) => (typeof o === "function" ? o(null, pub[0].address, 4) : o?.all ? cb(null, pub) : cb(null, pub[0].address, 4));

const root = path.resolve(import.meta.dirname, "..");
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const hb = load("../src/lib/monitoring/heartbeats.ts");
const { heartbeatState } = load("../src/lib/monitoring/heartbeat-state.ts");
const { pingKind } = load("../src/lib/monitoring/ping-kind.ts");
const flow = load("../src/lib/flow-checks/run.ts");
// Site visits go through one safe connection. Here it uses the stand-in below
load("../src/lib/security/safe-http.ts").transport.fetch = (url, init) => globalThis.fetch(url, init);
const { encryptFlowPassword } = load("../src/lib/security/flow-check-crypto.ts");

let passed = 0;
let failed = 0;
function check(name, ok, extra) {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra).slice(0, 400));
  }
}

// --- A small in-memory stand-in for the Supabase client ---
function makeDb(tables, opts = {}) {
  const from = (table) => {
    const filters = [];
    let op = "select";
    let values;
    let max = Infinity;
    let single = false;
    const q = {
      select: () => q,
      insert: (v) => ((op = "insert"), (values = v), q),
      update: (v) => ((op = "update"), (values = v), q),
      eq: (k, v) => (filters.push((r) => r[k] === v), q),
      in: (k, list) => (filters.push((r) => list.includes(r[k])), q),
      gte: (k, v) => (filters.push((r) => r[k] != null && r[k] >= v), q),
      neq: (k, v) => (filters.push((r) => r[k] !== v), q),
      is: (k, v) => (filters.push((r) => (r[k] ?? null) === v), q),
      not: (k, _is, v) => (filters.push((r) => (r[k] ?? null) !== v), q),
      or: (expr) => {
        const cutoff = expr.split("last_run_at.lt.")[1];
        filters.push((r) => !r.last_run_at || r.last_run_at < cutoff);
        return q;
      },
      order: () => q,
      limit: (n) => ((max = n), q),
      maybeSingle: () => ((single = true), q),
      then: (resolve, reject) => {
        try {
          const rows = (tables[table] ||= []);
          if (op === "insert") {
            if (opts.failInsert?.has(table)) return resolve({ data: null, error: { message: "insert failed" } });
            rows.push({ ...values });
            return resolve({ data: null, error: null });
          }
          const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, max);
          if (op === "update") hit.forEach((r) => Object.assign(r, values));
          const data = hit.map((r) => ({ ...r }));
          resolve({ data: single ? (data[0] ?? null) : data, error: null });
        } catch (e) {
          reject(e);
        }
      },
    };
    return q;
  };
  return { from, auth: { admin: { getUserById: async () => ({ data: { user: { email: "owner@example.com" } } }) } } };
}

// --- Fake outside world: emails recorded, login answers chosen per test ---
let emails = [];
let logins = 0;
let loginAnswer = () => new Response("welcome", { status: 200 });
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (url.includes("api.brevo.com")) {
    emails.push(JSON.parse(init.body));
    return new Response("{}", { status: 201 });
  }
  if (url.includes("/rest/v1/")) return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
  logins++;
  return loginAnswer(url, init);
};
const quiet = console.error;
console.error = () => {};

const NOW = Date.now();
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const APP = { id: "a1", name: "Shop <b>", url: "https://example.com" };
const beat = (o = {}) => ({ id: "h1", application_id: "a1", user_id: "u1", name: "Nightly backup", status: "up", last_ping_at: ago(20), expected_interval_minutes: 5, grace_minutes: 2, applications: APP, ...o });
const NONE = new Set();

// --- Heartbeat state ---
const st = (o) => heartbeatState(beat(o), NOW);
check("states", st({ last_ping_at: ago(4) }) === "healthy" && st({ last_ping_at: ago(6) }) === "late" && st() === "missed" && st({ status: "paused" }) === "paused");
check("never pinged is waiting", st({ status: "waiting", last_ping_at: null }) === "waiting");
check("just resumed is waiting, not missed", st({ status: "waiting" }) === "waiting");
check("already alerted shows missed", st({ status: "down" }) === "missed");
check("a failed run shows as failed until it is overdue", st({ status: "failed", last_ping_at: ago(1) }) === "failed" && st({ status: "failed" }) === "missed");
check("durations", hb.formatMinutes(1) === "1 minute" && hb.formatMinutes(60) === "1 hour" && hb.formatMinutes(125) === "2 hours 5 minutes" && hb.formatMinutes(1500) === "1 day 1 hour");

// --- Only a job's visit counts as a run ---
const visit = (q = "", h = {}) => pingKind(new Request(`https://pulse.test/api/heartbeat/abc${q}`, { headers: h }));
check("curl, fetch and schedulers count", visit() === "job" && pingKind({ url: "https://pulse.test/x", headers: new Map([["sec-fetch-dest", "empty"]]) }) === "job");
check("a person opening it in a tab doesn't", pingKind({ url: "https://pulse.test/x", headers: new Map([["sec-fetch-dest", "document"]]) }) === "person");
check("the test button doesn't", visit("?test=1") === "test" && visit("?test=0") === "job");

// --- Missed heartbeats ---
let t = { heartbeat_monitors: [beat()], applications: [APP] };
check("missed: one alert", (await hb.checkMissedHeartbeats(makeDb(t), NONE, NOW)) === 1 && t.alerts.length === 1, t.alerts);
check("alert text", t.alerts[0].title === "Scheduled job didn't run: Nightly backup" && t.alerts[0].severity === "high" && t.alerts[0].description.includes("every 5 minutes") && t.alerts[0].description.includes("20 minutes ago"));
check("email sent, name escaped", emails.length === 1 && emails[0].htmlContent.includes("Shop &lt;b&gt;") && !emails[0].htmlContent.includes("Security Alert") && emails[0].htmlContent.includes('href="https://pulse.test/dashboard/settings"'), emails[0]);
await hb.checkMissedHeartbeats(makeDb(t), NONE, NOW);
check("no repeat while still missing", t.alerts.length === 1);

t = { heartbeat_monitors: [beat()], applications: [APP] };
const shared = makeDb(t);
await Promise.all([hb.checkMissedHeartbeats(shared, NONE, NOW), hb.checkMissedHeartbeats(shared, NONE, NOW)]);
check("two runs at once: still one alert", t.alerts.length === 1, t.alerts);

for (const [name, row, m] of [
  ["on time", beat({ last_ping_at: ago(1) }), NONE],
  ["within grace", beat({ last_ping_at: ago(6) }), NONE],
  ["paused", beat({ status: "paused" }), NONE],
  ["waiting", beat({ status: "waiting", last_ping_at: null }), NONE],
  ["app in maintenance", beat(), new Set(["a1:u1"])],
]) {
  t = { heartbeat_monitors: [row], applications: [APP] };
  await hb.checkMissedHeartbeats(makeDb(t), m, NOW);
  check(`no alert: ${name}`, !t.alerts?.length && row.status !== "down");
}
t = { heartbeat_monitors: [beat()], applications: [APP] };
await hb.checkMissedHeartbeats(makeDb(t, { failInsert: new Set(["alerts"]) }), NONE, NOW);
check("alert not saved: tried again next run", t.heartbeat_monitors[0].status === "up" && (await hb.checkMissedHeartbeats(makeDb(t), NONE, NOW)) === 1);
emails = [];
t = { heartbeat_monitors: [beat()], applications: [APP], notification_preferences: [{ user_id: "u1", email_enabled: false }] };
await hb.checkMissedHeartbeats(makeDb(t), NONE, NOW);
check("emails off: alert but no email", t.alerts.length === 1 && emails.length === 0);

t = { applications: [APP] };
await hb.alertHeartbeatRecovered(makeDb(t), beat({ status: "down" }), NOW);
check("recovery alert", t.alerts.length === 1 && t.alerts[0].severity === "low" && t.alerts[0].title === "Scheduled job is running again: Nightly backup");

// --- When a login check alerts ---
const outcomes = (runs) => {
  let f = 0;
  return runs.map((ok) => {
    const k = flow.flowAlertFor(f, ok);
    f = ok ? 0 : f + 1;
    return k ? k[0] : "-";
  }).join("");
};
check("3 failures alert once, then recovery", outcomes([false, false, false, false, false, true, true]) === "--f--r-");
check("short blips stay quiet", outcomes([false, false, true, false, true]) === "-----");

// --- Login checks end to end ---
const enc = encryptFlowPassword("test-password");
const login = (o = {}) => ({
  id: "f1", user_id: "u1", application_id: "a1", name: "Main login", login_url: "https://example.com/login", content_type: "json", email_field: "email", password_field: "password",
  test_email: "t@example.com", encrypted_password: enc.encryptedPassword, iv: enc.iv, auth_tag: enc.authTag, expected_status: 200, expected_text: null, enabled: true, last_run_at: null, consecutive_failures: 0, applications: APP, ...o,
});
const run = async (tables, m = NONE, opts) => {
  tables.domain_verifications ??= [{ application_id: "a1", verified_at: ago(100) }];
  for (const c of tables.flow_checks) if (c.last_run_at) c.last_run_at = ago(40);
  return flow.runDueFlowChecks(makeDb(tables, opts), m);
};
t = { flow_checks: [login()] };
check("working login: passes, quiet", (await run(t)).processed === 1 && t.flow_check_results[0].ok === true && !t.alerts, t);

const before = logins;
const stolen = { flow_checks: [login()], domain_verifications: [] };
check("website not proven: no login is sent", (await run(stolen)).processed === 0 && logins === before && !stolen.flow_check_results?.length);

loginAnswer = () => new Response("private: someone@example.com", { status: 500 });
emails = [];
for (let i = 0; i < 5; i++) await run(t);
check("failing login: exactly one alert after 3", t.alerts?.length === 1 && t.flow_checks[0].consecutive_failures === 5 && t.flow_checks[0].last_status === "failing", t.alerts);
check("reason given, response text left out", t.alerts[0].description.includes("something broke on the server (code 500)") && !JSON.stringify([t.alerts, emails]).includes("private:"));
check("password never in alerts, emails or results", !JSON.stringify([t.alerts, emails, t.flow_check_results]).includes("test-password"));
loginAnswer = () => new Response("ok", { status: 200 });
await run(t);
check("recovery alert", t.alerts.length === 2 && t.alerts[1].severity === "low" && t.flow_checks[0].consecutive_failures === 0);

loginAnswer = () => new Response("", { status: 500 });
t = { flow_checks: [login({ consecutive_failures: 2 })] };
await run(t, NONE, { failInsert: new Set(["alerts"]) });
check("alert not saved: next failure tries again", t.flow_checks[0].consecutive_failures === 2 && !t.alerts?.length);
await run(t);
check("and then it is sent", t.alerts?.length === 1);

t = { flow_checks: [login()] };
logins = 0;
await run(t, new Set(["a1:u1"]));
check("maintenance: login not tested", logins === 0 && !t.flow_check_results);
const both = makeDb(t);
await Promise.all([flow.runDueFlowChecks(both, NONE), flow.runDueFlowChecks(both, NONE)]);
check("two runs at once: tested once", logins === 1, logins);
await flow.runDueFlowChecks(both, NONE);
check("not due yet: not tested again", logins === 1);

loginAnswer = (url) => (url.endsWith("/login") ? new Response(null, { status: 302, headers: { location: "/home" } }) : new Response("", { status: 405 }));
t = { flow_checks: [login({ expected_status: 302 })] };
await run(t);
check("a login that answers with a redirect can pass", t.flow_check_results[0].ok === true, t.flow_check_results);
loginAnswer = () => new Response(null, { status: 307, headers: { location: "https://evil.com/x" } });
t = { flow_checks: [login()] };
logins = 0;
await run(t);
check("password never follows a redirect to another site", logins === 1 && t.flow_check_results[0].ok === false);

console.error = quiet;
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
