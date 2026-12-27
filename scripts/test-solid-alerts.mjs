// An alert is right, and it arrives. Run: node scripts/test-solid-alerts.mjs
// Real code against an in-memory database. fetch and DNS are replaced: nothing leaves.
import path from "node:path";
import dns from "node:dns";
import jitiPkg from "jiti";

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-only", BREVO_API_KEY: "test-only", NEXT_PUBLIC_APP_URL: "https://pulse.test", CRON_SECRET: "test-secret", VERCEL_REGION: "bom1" });
dns.promises.lookup = async () => { throw new Error("offline"); };
console.error = () => {};
const root = path.resolve(import.meta.dirname, "..");
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const { recordCheckAndEvaluateHealth } = load("../src/lib/monitoring/engine.ts");
const { recordHealthCheckResult } = load("../src/lib/monitoring/health-check.ts");
const { secondOpinion, weighOpinions } = load("../src/lib/monitoring/second-opinion.ts");
const { retryAlertEmails, MAX_TRIES } = load("../src/lib/alerts/email-retry.ts");
const { notifyOwner } = load("../src/lib/alerts/notify-owner.ts");
const { checksAreRunning, warnIfChecksStopped } = load("../src/lib/monitoring/watchdog.ts");
const { sendEmail, emailOutcome } = load("../src/lib/email.ts");
const probe = load("../src/app/api/probe/route.ts");

let passed = 0, failed = 0;
const check = (name, ok, extra) => {
  if (ok) return passed++;
  failed++;
  console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra).slice(0, 500));
};

let emails = [], brevo = () => 201, other = () => new Response("[]", { headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (!url.includes("api.brevo.com/v3/smtp/email")) return other(url, init);
  const status = brevo();
  if (status === "offline") throw new TypeError("fetch failed");
  if (status < 300) emails.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ messageId: "<m1>" }), { status });
};

let nextId = 1;
function makeDb(t, opts = {}) {
  const from = (table) => {
    const filters = [];
    let op = "select", values, one = false, max = Infinity;
    const q = {
      select: () => q, order: () => q,
      insert: (v) => ((op = "insert"), (values = v), q),
      update: (v) => ((op = "update"), (values = v), q),
      delete: () => ((op = "delete"), q),
      eq: (k, v) => (filters.push((r) => (r[k] ?? (k === "email_tries" ? 0 : undefined)) === v), q),
      neq: (k, v) => (filters.push((r) => r[k] !== v), q),
      in: (k, v) => (filters.push((r) => v.includes(r[k])), q),
      gte: (k, v) => (filters.push((r) => r[k] >= v), q),
      lt: (k, v) => (filters.push((r) => r[k] < v), q),
      limit: (n) => ((max = n), q),
      maybeSingle: () => ((one = true), q),
      single: () => ((one = true), q),
      then: (resolve) => {
        const rows = (t[table] ||= []);
        if (opts.down?.includes(table)) return resolve({ data: null, count: null, error: { message: "down" } });
        if (op === "insert") {
          if (opts.noEmailState && "email_state" in values) return resolve({ data: null, error: { code: "PGRST204", message: "no column" } });
          const now = new Date().toISOString();
          const row = { id: `n${nextId++}`, created_at: now, started_at: now, checked_at: now, ...values };
          rows.push(row);
          return resolve({ data: one ? row : [row], error: null });
        }
        const hit = rows.filter((r) => filters.every((f) => f(r))).slice(0, max);
        if (op === "update") hit.forEach((r) => Object.assign(r, values));
        if (op === "delete") t[table] = rows.filter((r) => !hit.includes(r));
        resolve({ data: one ? (hit[0] ?? null) : hit.map((r) => ({ ...r })), count: hit.length, error: null });
      },
    };
    return q;
  };
  return { from, auth: { admin: { getUserById: async () => (opts.noUser ? { data: { user: null }, error: { message: "x" } } : { data: { user: { email: "owner@example.com" } }, error: null }) } } };
}
const APP = { id: "a1", user_id: "u1", name: "Shop", url: "https://shop.example" };
const DOWN = { ok: false, status: "down", statusCode: 500, responseTimeMs: 90, isSlow: false, errorMessage: "Something broke on the server (code 500)" };
const UP = { ok: true, status: "online", statusCode: 200, responseTimeMs: 90, isSlow: false, errorMessage: null };
const fresh = () => { emails = []; brevo = () => 201; };
const later = (min) => Date.now() + min * 60_000;

// --- Is it really down? ---
check("two countries agree: down", weighOpinions(DOWN, false).ok === false && weighOpinions(DOWN, false).failedElsewhere);
const local = weighOpinions(DOWN, true);
check("opens elsewhere: not down, but shown", local.ok && local.status === "degraded" && local.errorMessage.includes("not from India"));
check("nobody to ask: the first answer stands", weighOpinions(DOWN, null) === DOWN);
check("a working site isn't questioned", weighOpinions(UP, false) === UP);
const ask = async (body, status = 200) => { other = async () => new Response(JSON.stringify(body), { status }); return secondOpinion(APP.url); };
check("second opinion: yes, no", (await ask({ up: true, region: "iad1" })) === true && (await ask({ up: false, region: "iad1" })) === false);
check("second opinion: the same place, errors and nonsense don't count", (await ask({ up: true, region: "bom1" })) === null && (await ask({ up: true }, 500)) === null && (await ask({ hello: 1 })) === null);
other = async () => { throw new TypeError("offline"); };
check("second opinion: unreachable", (await secondOpinion(APP.url)) === null);

const { NextRequest } = load("next/server");
const visit = async (url, secret = "test-secret") => {
  const res = await probe.POST(new NextRequest("https://pulse.test/api/probe", { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify({ url }) }));
  return { status: res.status, ...(await res.json()) };
};
let visited = [];
other = async (url) => { visited.push(url); return url.includes("moved") && !url.endsWith("/end") ? new Response(null, { status: 302, headers: { location: "/end" } }) : url.includes("inside") ? new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }) : new Response("x", { status: url.includes("broken") ? 500 : 200 }); };
check("probe: only with the secret", (await visit("https://a.example", "wrong")).status === 401 && !visited.length);
check("probe: up, broken, moved", (await visit("https://a.example")).up === true && (await visit("https://broken.example")).up === false && (await visit("https://moved.example")).up === true);
visited = [];
for (const u of ["http://localhost", "http://127.0.0.1", "http://[::1]/", "http://169.254.169.254/", "http://2130706433/", "ftp://a.example", "https://db.internal", "https://a.example:8443", "nonsense", ""]) check(`probe refuses ${u || "nothing"}`, (await visit(u)).status === 400);
check("probe never visited those", !visited.length, visited);
check("probe: a redirect to an internal address isn't followed", (await visit("https://inside.example")).up === false && visited.length === 1);
other = () => new Response("[]", { headers: { "Content-Type": "application/json" } });

// --- One outage, from the first failure to the email ---
let t = {}, db = makeDb(t);
fresh();
await recordCheckAndEvaluateHealth(db, APP, { ...DOWN, failedElsewhere: true });
await recordCheckAndEvaluateHealth(db, APP, DOWN);
check("down: one alert, one email, marked as sent", t.alerts.length === 1 && emails.length === 1 && t.alerts[0].email_state === "sent", [t.alerts, emails.length]);
check("down: says who checked, why and what to do", /another country, and it failed every time\. Reason: .*What to do:/.test(t.alerts[0].description), t.alerts[0].description);
await recordCheckAndEvaluateHealth(db, APP, UP);
await recordCheckAndEvaluateHealth(db, APP, UP);
check("back: one more of each", t.alerts.length === 2 && emails.length === 2 && t.monitoring_incidents[0].status === "resolved");

// --- The alert couldn't be saved ---
t = {}; fresh();
await recordCheckAndEvaluateHealth(makeDb(t, { down: ["alerts"] }), APP, DOWN);
check("alert not saved: the outage isn't marked as told", t.monitoring_incidents.length === 0 && !emails.length);
await recordCheckAndEvaluateHealth(makeDb(t), APP, DOWN);
check("...so the next check alerts after all", t.alerts.length === 1 && emails.length === 1);
await recordCheckAndEvaluateHealth(makeDb(t, { down: ["alerts"] }), APP, UP);
check("recovery not saved: tried again next time", t.monitoring_incidents[0].status === "open");
await recordCheckAndEvaluateHealth(makeDb(t), APP, UP);
check("...and then told", t.alerts.length === 2 && t.monitoring_incidents[0].status === "resolved");
t = {}; fresh();
const bad = { status: "unhealthy", statusCode: 503, responseExcerpt: null, errorMessage: "Your app's database is paused or down" };
for (let i = 0; i < 3; i++) await recordHealthCheckResult(makeDb(t, { down: ["alerts"] }), APP, bad, "/api/health");
check("backend alert not saved: not marked as told", t.health_check_incidents.length === 0);
await recordHealthCheckResult(makeDb(t), APP, bad, "/api/health");
check("...told at the next check", t.alerts.length === 1 && emails.length === 1);

// --- The email couldn't be sent ---
t = {}; db = makeDb(t); fresh();
brevo = () => 400;
await recordCheckAndEvaluateHealth(db, APP, DOWN);
t.alerts[0].applications = APP;
check("email refused: alert saved, email still waiting", t.alerts[0].email_state === "pending" && !emails.length);
check("not retried while it may still be on its way", (await retryAlertEmails(db)) === 0 && !t.alerts[0].email_tries);
check("still broken: keeps waiting", (await retryAlertEmails(db, later(10))) === 0 && t.alerts[0].email_state === "pending" && t.alerts[0].email_tries === 1);
brevo = () => 201;
check("works again: sent once, and says it is late", (await retryAlertEmails(db, later(20))) === 1 && emails.length === 1 && emails[0].htmlContent.includes("This email is late") && t.alerts[0].email_state === "sent");
check("never sent twice", (await retryAlertEmails(db, later(30))) === 0 && emails.length === 1);
Object.assign(t.alerts[0], { email_state: "pending", email_tries: MAX_TRIES - 1 }); brevo = () => 400;
await retryAlertEmails(db, later(30));
check("gives up in the end, and says so", t.alerts[0].email_state === "failed");
Object.assign(t.alerts[0], { email_state: "pending", email_tries: 0 }); fresh();
await retryAlertEmails(db, later(25 * 60));
check("a day late is too late", t.alerts[0].email_state === "failed" && !emails.length);
t = {}; fresh();
await notifyOwner(makeDb(t, { noUser: true }), { user_id: "u1", application_id: "a1", severity: "high", title: "x", description: "y" }, APP);
check("couldn't look up the address: waiting, not forgotten", t.alerts[0].email_state === "pending");
t = { notification_preferences: [{ user_id: "u1", email_enabled: false }] }; fresh();
await notifyOwner(makeDb(t), { user_id: "u1", application_id: "a1", severity: "high", title: "x", description: "y" }, APP);
check("emails turned off: respected, not retried", t.alerts[0].email_state === "off" && !emails.length);
t = {}; fresh();
const res = await notifyOwner(makeDb(t, { noEmailState: true }), { user_id: "u1", application_id: "a1", severity: "high", title: "x", description: "y" }, APP);
check("before the database script is run: works as before", res.ok && t.alerts.length === 1 && emails.length === 1);

let tries = 0; fresh();
brevo = () => (++tries === 1 ? 503 : 201);
check("a hiccup is tried again at once", (await sendEmail({ to: [], subject: "", htmlContent: "" })).messageId === "<m1>" && tries === 2);
tries = 0; brevo = () => (++tries, 400);
check("a refusal isn't", !(await sendEmail({ to: [], subject: "", htmlContent: "" })).ok && tries === 1);
const outcome = async (...events) => { other = async () => new Response(JSON.stringify({ events: events.map((event) => ({ event })) })); return emailOutcome("<m1>"); };
check("outcome", (await outcome("requests")) === "unknown" && (await outcome("requests", "delivered")) === "delivered" && (await outcome("requests", "hardBounces")) === "refused" && (await outcome("blocked")) === "refused" && (await outcome("deferred")) === "unknown");

// --- Who watches Pulse? ---
const job = (min) => ({ monitoring_jobs: [{ status: "completed", completed_at: new Date(Date.now() - min * 60_000).toISOString() }] });
fresh();
check("checks running: quiet", !(await warnIfChecksStopped(makeDb(job(12)))) && !emails.length);
check("checks stopped: email", (await warnIfChecksStopped(makeDb(job(90)))) && emails.length === 1 && emails[0].subject.includes("stopped"));
check("never ran, or no database: not 'running'", !(await checksAreRunning(makeDb({}))).running && !(await checksAreRunning(makeDb({}, { down: ["monitoring_jobs"] }))).database);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
