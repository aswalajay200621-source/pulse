// Expiry reminders, backend and error emails, and the monitoring time limit.
// Run: node scripts/test-launch-blockers.mjs
// Runs the real code against an in-memory database. fetch and DNS are replaced: nothing leaves.
import path from "node:path";
import dns from "node:dns";
import jitiPkg from "jiti";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
process.env.BREVO_API_KEY = "test-only";
process.env.NEXT_PUBLIC_APP_URL = "https://pulse.test";
dns.promises.lookup = async () => { throw new Error("offline"); };

const root = path.resolve(import.meta.dirname, "..");
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const { registrableDomain } = load("../src/lib/expiry/registrable-domain.ts");
const { remindIfClose, runDueExpiryChecks } = load("../src/lib/expiry/auto.ts");
const { recordHealthCheckResult } = load("../src/lib/monitoring/health-check.ts");
const { alertError } = load("../src/lib/errors/alert-error.ts");
const { runChecks, limiter } = load("../src/lib/monitoring/run-checks.ts");

let passed = 0;
let failed = 0;
function check(name, ok, extra) {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra).slice(0, 400));
  }
}

let emails = [];
globalThis.fetch = async (input, init) => {
  if (String(input).includes("api.brevo.com")) emails.push(JSON.parse(init.body));
  return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
};
console.error = () => {};

// --- In-memory stand-in for the Supabase client ---
let nextId = 1;
function makeDb(tables, { failInsert = [] } = {}) {
  const from = (table) => {
    const filters = [];
    let op = "select", values, one = false, max = Infinity;
    const q = {
      select: () => q,
      insert: (v) => ((op = "insert"), (values = v), q),
      update: (v) => ((op = "update"), (values = v), q),
      delete: () => ((op = "delete"), q),
      eq: (k, v) => (k.includes(".") || filters.push((r) => r[k] === v), q),
      is: () => (filters.push((r) => !(tables.expiry_items || []).some((i) => i.application_id === r.id)), q),
      not: (k) => (filters.push((r) => r[k] != null), q),
      gte: (k, v) => (filters.push((r) => r[k] >= v), q),
      lt: (k, v) => (filters.push((r) => r[k] < v), q),
      or: (e) => {
        const cut = e.split("last_checked_at.lt.")[1];
        const starts = [...e.matchAll(/title\.like\.([^*]+)\*/g)].map((m) => m[1]);
        filters.push(cut ? (r) => !r.last_checked_at || r.last_checked_at < cut : (r) => starts.some((s) => r.title.startsWith(s)));
        return q;
      },
      order: () => q,
      limit: (n) => ((max = n), q),
      maybeSingle: () => ((one = true), q),
      single: () => ((one = true), q),
      then: (resolve) => {
        const rows = (tables[table] ||= []);
        if (op === "insert") {
          const dup = table === "expiry_reminders" && rows.some((r) => ["expiry_item_id", "threshold", "expiry_date_snapshot"].every((k) => r[k] === values[k]));
          if (dup || failInsert.includes(table)) return resolve({ data: null, error: { message: "refused" } });
          const row = { id: `n${nextId++}`, created_at: new Date().toISOString(), ...values };
          rows.push(row);
          return resolve({ data: one ? row : [row], error: null });
        }
        const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, max);
        if (op === "update") hit.forEach((r) => Object.assign(r, values));
        if (op === "delete") tables[table] = rows.filter((r) => !hit.includes(r));
        resolve({ data: one ? (hit[0] ?? null) : hit.map((r) => ({ ...r })), count: hit.length, error: null });
      },
    };
    return q;
  };
  return { from, auth: { admin: { getUserById: async () => ({ data: { user: { email: "owner@example.com" } } }) } } };
}
const APP = { id: "a1", user_id: "u1", name: "Shop", url: "https://shop.example", monitoring_enabled: true };
const inDays = (d) => new Date(Date.now() + d * 86_400_000 - 60_000).toISOString();
const item = (days, o = {}) => ({ id: "i1", user_id: "u1", application_id: "a1", name: "Payment key", source: "manual", expiry_date: inDays(days), last_checked_at: null, applications: APP, ...o });

// --- Whose address is it? ---
const dom = (h) => registrableDomain(h).domain;
check("own domains", dom("www.example.com") === "example.com" && dom("app.shop.co.in") === "shop.co.in" && dom("example.in") === "example.in" && dom("shop.io") === "shop.io");
check("hosting addresses are not the user's", registrableDomain("blood.vercel.app").sharedHost && registrableDomain("me.github.io").sharedHost && dom("x.netlify.app") === null);

// --- Reminders ---
for (const [days, words] of [[25, "runs out in 25 days"], [5, "runs out in 5 days"], [1, "runs out in 1 day"], [-2, "has expired"]]) {
  emails = [];
  const t = {};
  const db = makeDb(t);
  const it = item(days);
  await remindIfClose(db, it, APP);
  await remindIfClose(db, it, APP);
  check(`${days} days: one alert, one email`, t.alerts.length === 1 && emails.length === 1 && t.alerts[0].title === `Payment key ${words}`, [t.alerts, emails.length]);
}
let t = {};
check("60 days left: quiet", !(await remindIfClose(makeDb(t), item(60), APP)) && !t.alerts);
check("self-renewing certificate: quiet at 25 days, not at 5", !(await remindIfClose(makeDb({}), item(25), APP, { skip30Days: true })) && (await remindIfClose(makeDb({}), item(5), APP, { skip30Days: true })));
t = {};
emails = [];
await remindIfClose(makeDb(t), item(5, { application_id: null }), null);
check("reminder without an app: email only", emails.length === 1 && !t.alerts && emails[0].htmlContent.includes("https://pulse.test/dashboard/expiry") && !emails[0].htmlContent.includes("Your app:"));
t = {};
await remindIfClose(makeDb(t, { failInsert: ["alerts"] }), item(5), APP);
check("alert not saved: tried again next time", t.expiry_reminders.length === 0 && (await remindIfClose(makeDb(t), item(5), APP)));
t = { expiry_items: [item(5)] };
emails = [];
await Promise.all([runDueExpiryChecks(makeDb(t)), runDueExpiryChecks(makeDb(t))]);
await runDueExpiryChecks(makeDb(t));
check("scheduled run: reminder sent once, days updated", emails.length === 1 && t.expiry_items[0].days_remaining === 5 && t.expiry_items[0].status === "expiring_soon", [emails.length, t.expiry_items]);
const old = inDays(200);
t = { expiry_items: [{ id: "c1", user_id: "u1", application_id: "a1", category: "ssl_certificate", source: "tls_handshake", target_host: APP.url, expiry_date: old, issuer: "CA", last_checked_at: inDays(-2), applications: APP }] };
await runDueExpiryChecks(makeDb(t));
const cert = t.expiry_items.find((i) => i.id === "c1");
check("failed lookup keeps the known date", cert.expiry_date === old && cert.status === "healthy" && cert.last_checked_at > inDays(-1) && Boolean(cert.error_message), cert);
t = { applications: [APP] };
const first = await runDueExpiryChecks(makeDb(t));
check("a new app is looked up without anyone clicking", first.apps === 1 && t.expiry_items.length === 2, t.expiry_items);

// --- Backend emails ---
const bad = { status: "unhealthy", statusCode: 503, responseExcerpt: null, errorMessage: "Your app's database is paused or down" };
const good = { status: "healthy", statusCode: 200, responseExcerpt: null, errorMessage: null };
t = {};
emails = [];
const db = makeDb(t);
for (let i = 0; i < 5; i++) await recordHealthCheckResult(db, APP, bad, "/api/health");
check("backend down: one alert and one email", t.alerts.length === 1 && emails.length === 1 && emails[0].subject.includes("database is paused or down"), [t.alerts, emails.length]);
t.health_check_results.length = 0;
await recordHealthCheckResult(db, APP, good, "/api/health");
check("backend back: one more of each", t.alerts.length === 2 && emails.length === 2 && t.health_check_incidents[0].status === "resolved");

// --- Error emails ---
t = { applications: [APP] };
emails = [];
for (let i = 0; i < 6; i++) await alertError(makeDb(t), { user_id: "u1", application_id: "a1", severity: "medium", title: `New error: E${i} <b>`, description: "x" });
check("6 new errors: 6 alerts, 1 email", t.alerts.length === 6 && emails.length === 1 && emails[0].htmlContent.includes("&lt;b&gt;") && emails[0].htmlContent.includes("?tab=errors"), emails.length);
t.alerts.forEach((a) => (a.created_at = inDays(-1)));
await alertError(makeDb(t), { user_id: "u1", application_id: "a1", severity: "medium", title: "New error: later", description: "x" });
check("an hour later: email again", emails.length === 2);

// --- Time limit (fake clock) ---
const realNow = Date.now, realTimeout = globalThis.setTimeout;
let clock = 0, timers = [];
Date.now = () => clock;
globalThis.setTimeout = (fn, ms = 0) => { timers.push({ at: clock + ms, fn }); return 0; };
const sleep = (ms) => new Promise((r) => globalThis.setTimeout(r, ms));
async function run(apps, budgetMs = 45_000) {
  clock = 0; timers = [];
  const seen = new Map();
  const done = runChecks({ apps, budgetMs, check: async (a) => { await sleep(a.ms); return { ok: a.up }; }, record: async (a, r) => { seen.set(a, r.ok); await sleep(300); } });
  let finished; done.then((s) => (finished = s));
  while (!finished) {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    if (finished) break;
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift();
    if (!next) throw new Error("stuck");
    clock = Math.max(clock, next.at);
    next.fn();
  }
  return { ...finished, seen, took: clock };
}
const many = (n, a) => Array.from({ length: n }, () => ({ ...a }));
const mixed = [...many(30, { up: false, ms: 10_000 }), ...many(300, { up: true, ms: 400 })];
let r = await run(mixed);
check("30 dead sites don't stop 300 working ones", r.up === 300 && r.down === 30 && r.leftOver === 0 && r.took <= 46_000, { ...r, seen: 0 });
r = await run([{ up: false, ms: 10_000 }]);
check("one slow dead site is confirmed in time", r.down === 1 && r.took <= 46_000, r.took);
r = await run(many(400, { up: false, ms: 10_000 }));
check("far too many: stops in time, rest left for next run", r.took <= 52_000 && r.leftOver > 0 && r.down + r.leftOver === 400, { ...r, seen: 0 });
let active = 0, peak = 0;
const lim = limiter(3);
Date.now = realNow; globalThis.setTimeout = realTimeout;
await Promise.all(many(20, {}).map(() => lim(async () => { peak = Math.max(peak, ++active); await new Promise((x) => setImmediate(x)); active--; })));
check("never more than the limit at once", peak === 3, peak);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
