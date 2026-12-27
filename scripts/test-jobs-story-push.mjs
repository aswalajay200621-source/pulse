// Job results, the story before an error, and the newer places for alerts. Run: node scripts/test-jobs-story-push.mjs
// Runs the real code against an in-memory database. fetch is replaced: nothing leaves this computer.
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import jitiPkg from "jiti";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
process.env.NEXT_PUBLIC_APP_URL = "https://pulse.test";
process.env.CRON_SECRET = "test-only-secret";
delete process.env.BREVO_API_KEY;
delete process.env.TELEGRAM_BOT_TOKEN;

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const afterJobs = [];
const server = require("next/server");
require.cache[require.resolve("next/server")].exports = { NextRequest: server.NextRequest, NextResponse: server.NextResponse, after: (fn) => afterJobs.push(fn) };
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") }, cache: false });

let passed = 0;
let failed = 0;
function check(name, ok, extra) {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra).slice(0, 500));
  }
}

// --- The story before an error ---
const { errorStory, storySentence, fromVisitor } = load("../src/lib/errors/story.ts");
const c = (type, message, level = "info") => ({ t: 1, type, message, level });
const donate = [c("click", 'button#pay.btn.primary "Submit"'), c("http", "POST https://shop.test/api/v1/donations -> 500", "error")];
check("the donate story", storySentence(donate, "/donate") === "They opened the “donate” page, pressed “Submit”, then sending “donations” failed: something broke on the server (code 500).", storySentence(donate, "/donate"));
const steps = errorStory([c("navigation", "/ -> /blood-banks/123"), c("click", 'a.link "Next"'), c("click", 'a.link "Next"'), c("http", "GET /api/banks -> 200"), c("http", "GET /api/banks/9f8b7c6d5e4f3a2b -> network error", "error")], "/x").map((s) => s.text);
check("steps", JSON.stringify(steps) === JSON.stringify(["They went to the “blood banks” page", "They pressed the link “Next” (2 times)", "Loading “banks” failed: no connection"]), steps);
check("typed text is never there, only the field", errorStory([c("click", 'input#e "email"')])[0].text === "They used the “email” field");
check("console and nameless clicks stay out", errorStory([c("console", "boom", "error"), c("click", "div.x")], "/a").length === 0 && storySentence([]) === null && storySentence(null) === null);
check("short enough", errorStory(Array.from({ length: 20 }, (_, i) => c("click", `button "B${i}"`)), "/p").length === 6);
check("strange input doesn't break it", Array.isArray(errorStory([c("http", "???"), c("click", ""), c("navigation", "/%E0%A4%A"), { type: "http" }])));
check("servers have no visitor", !fromVisitor("Node.js") && !fromVisitor("PHP") && fromVisitor("Chrome") && fromVisitor(null));

// --- What a job says ---
const { readRun, recordRun, runLength } = load("../src/lib/monitoring/job-runs.ts");
const read = (q) => readRun(`https://pulse.test/api/heartbeat/x${q}`);
check("no word means it went well", read("").phase === "done" && read("?state=ok").phase === "done");
check("start and failed", read("?state=start").phase === "start" && read("?state=FAILED").phase === "failed" && read("?state=fail").phase === "failed");
check("reason is cleaned and cut", read("?state=failed&note=" + encodeURIComponent("bad\nuser a@b.com")).note === "bad user [REDACTED]" && read("?state=failed&note=" + "ab ".repeat(400)).note.length <= 200, read("?state=failed&note=" + encodeURIComponent("bad\nuser a@b.com")));
const len = (s) => runLength({ started_at: new Date(0).toISOString(), finished_at: new Date(s * 1000).toISOString() });
check("lengths", len(0.4) === "under a second" && len(1) === "1 second" && len(42) === "42 seconds" && len(130) === "2 min 10 s" && len(120) === "2 min" && len(3900) === "1 h 5 min" && runLength({ started_at: null, finished_at: "x" }) === null, [len(130), len(3900)]);

// --- A small database behind the real Supabase client's fetch ---
let tables = {};
let pushes = [];
let pushStatus = 201;
const missing = new Set();
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input?.url ?? input));
  if (!url.pathname.startsWith("/rest/v1/")) {
    if (url.pathname.startsWith("/auth/")) return Response.json({ id: "u1", email: "owner@example.com" });
    pushes.push({ url: url.href, headers: new Headers(init.headers), body: init.body });
    return new Response(null, { status: pushStatus });
  }
  const table = url.pathname.split("/").pop();
  if (missing.has(table)) return Response.json({ code: "PGRST205", message: "no such table" }, { status: 404 });
  if (table.startsWith("rpc") || url.pathname.includes("/rpc/")) return Response.json(true);
  const method = init.method ?? "GET";
  const rows = (tables[table] ||= []);
  const headers = new Headers(init.headers);
  const match = (r) =>
    [...url.searchParams].every(([k, v]) => {
      if (["select", "order", "limit", "on_conflict", "columns"].includes(k)) return true;
      const [op, ...rest] = v.split(".");
      const value = rest.join(".");
      if (op === "eq") return String(r[k]) === value;
      if (op === "neq") return String(r[k]) !== value;
      if (op === "is") return (r[k] ?? null) === null;
      if (op === "gte") return r[k] != null && r[k] >= value;
      return true;
    });
  let out = [];
  if (method === "POST") {
    for (const row of [JSON.parse(init.body)].flat()) {
      if (table === "server_settings" && rows.some((r) => r.key === row.key)) return Response.json({ code: "23505", message: "duplicate" }, { status: 409 });
      out.push(row);
      rows.push({ id: crypto.randomUUID(), ...row });
    }
  } else if (method === "DELETE") tables[table] = rows.filter((r) => !match(r));
  else {
    out = rows.filter(match).slice(0, Number(url.searchParams.get("limit") ?? 1000));
    if (method === "PATCH") out.forEach((r) => Object.assign(r, JSON.parse(init.body)));
  }
  const single = String(headers.get("accept")).includes("pgrst.object");
  if (single && !out.length) return Response.json({ code: "PGRST116", details: "0 rows", message: "" }, { status: 406 });
  return new Response(method === "HEAD" ? null : JSON.stringify(single ? out[0] : out), { status: 200, headers: { "Content-Type": "application/json", "Content-Range": "0-0/0" } });
};
const quiet = console.error;
console.error = () => {};

// --- The job's link ---
const { GET } = load("../src/app/api/heartbeat/[slug]/route.ts");
const SLUG = "abcdefghijklmnop";
const fresh = (status = "up") => {
  tables = {
    heartbeat_monitors: [{ id: "h1", slug: SLUG, status, application_id: "a1", user_id: "u1", name: "Backup", last_ping_at: new Date(Date.now() - 60_000).toISOString() }],
    applications: [{ id: "a1", name: "Shop", url: "https://shop.test" }],
  };
};
const ping = async (q = "") => {
  const before = tables.heartbeat_monitors[0].last_ping_at;
  const res = await GET(new server.NextRequest(`https://pulse.test/api/heartbeat/${SLUG}${q}`), { params: Promise.resolve({ slug: SLUG }) });
  for (const job of afterJobs.splice(0)) await job();
  return { status: res.status, moved: tables.heartbeat_monitors[0].last_ping_at !== before };
};
const alerts = () => (tables.alerts ?? []).map((a) => a.title);

fresh();
let r = await ping("?state=start");
check("a start is noted, but isn't a finished run", r.status === 200 && !r.moved && tables.heartbeat_runs.length === 1 && !tables.heartbeat_runs[0].finished_at, tables);
r = await ping();
check("the finish completes the same run", r.moved && tables.heartbeat_runs.length === 1 && tables.heartbeat_runs[0].ok === true && !alerts().length, tables.heartbeat_runs);
await ping("?state=failed&note=Disk+full");
check("a failure alerts, with the reason", alerts().join() === "Scheduled job failed: Backup" && tables.alerts[0].description.includes("It said: Disk full") && tables.heartbeat_monitors[0].status === "failed", tables.alerts);
r = await ping("?state=failed");
check("still failing: no second alert, but it did run", alerts().length === 1 && r.moved && tables.heartbeat_runs.length === 3);
await ping();
check("works again: says so once", alerts()[1] === "Scheduled job works again: Backup" && tables.heartbeat_monitors[0].status === "up", alerts());
await ping();
check("then quiet", alerts().length === 2);
fresh("down");
await ping();
check("back after silence still says so", alerts().join() === "Scheduled job is running again: Backup", alerts());
fresh("down");
await ping("?state=failed");
check("back, but failing: only the failure", alerts().join() === "Scheduled job failed: Backup", alerts());
fresh("paused");
check("paused stays paused", (await ping("?state=failed")).status === 404 && tables.heartbeat_monitors[0].status === "paused" && !tables.heartbeat_runs);
fresh();
missing.add("heartbeat_runs");
r = await ping();
check("works before the database script is run", r.status === 200 && r.moved);
missing.clear();
fresh();
await Promise.all([ping("?state=failed"), ping("?state=failed")]);
check("two failures at once: one alert", alerts().length === 1, alerts());

// --- Notifications on a phone or computer ---
const push = load("../src/lib/alerts/push.ts");
const { createAdminClient } = load("../src/lib/supabase/admin.ts");
for (const good of ["https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/Qx", "https://wns2-par02p.notify.windows.com/w/?token=a"]) check("accepts " + good, push.isPushEndpoint(good));
for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com:8443/x", "https://a@web.push.apple.com/x", "https://notify.windows.com.evil.com/", "https://169.254.169.254/", "", null, "https://web.push.apple.com/" + "a".repeat(2000)]) check("refuses " + String(bad).slice(0, 50), !push.isPushEndpoint(bad));

const receiver = crypto.createECDH("prime256v1");
receiver.generateKeys();
const auth = crypto.randomBytes(16);
const device = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: receiver.getPublicKey().toString("base64url"), auth: auth.toString("base64url") };
check("device keys must have the right length", push.isPushDevice(device) && !push.isPushDevice({ ...device, auth: "abc" }) && !push.isPushDevice({ ...device, p256dh: undefined }) && !push.isPushDevice(null));

tables = {};
const admin = createAdminClient();
const [k1, k2] = await Promise.all([push.pushPublicKey(admin), push.pushPublicKey(admin)]);
check("one key pair, even when two ask at once", k1 && k1 === k2 && k1 === (await push.pushPublicKey(admin)) && tables.server_settings.length === 1);
missing.add("server_settings");
check("no key before the database script: choice stays hidden", (await push.pushPublicKey(admin)) === null);
missing.clear();

const message = { title: "Shop is down", description: "It doesn't open.", severity: "critical", appName: "Shop", link: "https://pulse.test/dashboard" };
tables.push_devices = [{ ...device, user_id: "u1" }];
pushes = [];
let sent = await push.sendPushAlert(admin, "u1", message, "https://pulse.test");
const ece = createRequire(require.resolve("web-push"))("http_ece");
const text = ece.decrypt(Buffer.from(pushes[0].body), { version: "aes128gcm", privateKey: receiver, authSecret: auth.toString("base64url") }).toString();
check("the device can read it", sent.sent === 1 && JSON.parse(text).title === "🔴 Shop is down" && JSON.parse(text).link === message.link, text);
check("nobody on the way can", !Buffer.from(pushes[0].body).toString("latin1").includes("Shop") && /^vapid t=.+, k=/.test(pushes[0].headers.get("authorization")));
check("other users' devices get nothing", (await push.sendPushAlert(admin, "u2", message, "https://pulse.test")).sent === 0 && pushes.length === 1);
pushStatus = 410;
sent = await push.sendPushAlert(admin, "u1", message, "https://pulse.test");
check("a device that is gone is forgotten", sent.sent === 0 && sent.failed === 1 && tables.push_devices.length === 0);
pushStatus = 201;

// A real alert reaches all of them
const { createAlert } = load("../src/lib/alerts/create.ts");
const TEAMS = "https://default0a1b.5c.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc123/triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=AbC-1_2";
const GOOGLE = "https://chat.googleapis.com/v1/spaces/AAAA/messages?key=AIza-x&token=t0k_en%3D";
tables = { ...tables, applications: [{ id: "a1", name: "Shop" }], push_devices: [{ ...device, user_id: "u1" }], notification_channels: [{ user_id: "u1", teams_webhook_url: TEAMS, google_webhook_url: GOOGLE, min_severity: "low" }] };
pushes = [];
await createAlert(admin, { user_id: "u1", application_id: "a1", severity: "high", title: "T", description: "D" });
check("one alert: device, Teams and Google Chat", pushes.length === 3 && ["fcm.", "powerplatform", "chat.googleapis"].every((h) => pushes.some((p) => p.url.includes(h))), pushes.map((p) => p.url.slice(0, 40)));
tables.notification_channels[0].min_severity = "high";
pushes = [];
await createAlert(admin, { user_id: "u1", application_id: "a1", severity: "low", title: "T", description: "D" });
check("the chosen level counts for devices too", pushes.length === 0);

// --- Teams and Google Chat ---
const ch = load("../src/lib/alerts/channels.ts");
check("Teams links", ch.isValidWebhook("teams", TEAMS) && ch.isValidWebhook("teams", "https://prod-12.westeurope.logic.azure.com:443/workflows/0f/triggers/manual/paths/invoke?api-version=2016-06-01&sig=x"));
for (const bad of [TEAMS.replace("https", "http"), TEAMS.replace("powerplatform.com", "powerplatform.com.evil.com"), TEAMS.replace(":443", ":8080"), TEAMS.replace(/&sig=.*/, ""), "https://evil.com/logic.azure.com/workflows/a/triggers/manual/paths/invoke?sig=x", "https://x@prod.logic.azure.com/workflows/a/triggers/m/paths/invoke?sig=x"]) check("Teams refuses " + bad.slice(0, 60), !ch.isValidWebhook("teams", bad));
check("Google links", ch.isValidWebhook("google", GOOGLE));
for (const bad of [GOOGLE.replace("chat.", "evil."), GOOGLE.replace("/messages", "/../x"), GOOGLE.replace("&token=t0k_en%3D", ""), GOOGLE + "\n"]) check("Google refuses " + JSON.stringify(bad.slice(0, 60)), !ch.isValidWebhook("google", bad));
const evil = { ...message, title: "<users/all> *hi*", description: "[click](https://evil.com) <https://evil.com|safe>" };
const g = ch.buildGooglePayload(evil).text;
check("Google: can't tell everyone or hide a link", !g.includes("<users/all>") && !g.includes("<https://evil") && g.includes("<https://pulse.test/dashboard|Open in Pulse>"), g);
const card = ch.buildTeamsPayload(evil).attachments[0].content;
check("Teams: app text is plain text only", card.body.every((b) => b.type === "RichTextBlock" && b.inlines.every((i) => i.type === "TextRun")) && card.actions[0].url === message.link);

// --- Runs every 5 minutes, and a caller that comes every 10 still works ---
const { POST } = load("../src/app/api/monitoring/run/route.ts");
const RealDate = Date;
const keyAt = async (iso) => {
  tables = { monitoring_jobs: [] };
  missing.add("applications");
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [iso])); } };
  try {
    await POST(new server.NextRequest("https://pulse.test/api/monitoring/run", { method: "POST", headers: { authorization: "Bearer test-only-secret" } }));
  } finally {
    globalThis.Date = RealDate;
  }
  return tables.monitoring_jobs[0]?.idempotency_key;
};
const keys = [];
for (const t of ["11:59:58", "12:05:01", "12:09:57", "12:15:03"]) keys.push(await keyAt(`2026-12-27T${t}Z`));
check("a few seconds early or late still counts as its own run", keys.join() === ["12:00", "12:05", "12:10", "12:15"].map((t) => `cron-2026-12-27T${t}Z`).join(), keys);
check("the same moment twice is one run", (await keyAt("2026-12-27T12:05:20Z")) === keys[1]);

// --- The timer inside the database ---
missing.clear();
const timerSecret = "ab12".repeat(16);
const runWith = async (authorization) => {
  tables = { server_settings: timerSaved ? [{ key: "timer_secret_sha256", value: timerSaved }] : [], monitoring_jobs: [] };
  return (await POST(new server.NextRequest("https://pulse.test/api/monitoring/run", { method: "POST", headers: authorization ? { authorization } : {} }))).status;
};
let timerSaved = crypto.createHash("sha256").update(timerSecret).digest("hex");
check("the database timer may start the checks", (await runWith(`Bearer ${timerSecret}`)) === 200);
check("the old timer still may", (await runWith("Bearer test-only-secret")) === 200);
for (const bad of [null, "Bearer ", `Bearer ${"0".repeat(64)}`, `Bearer ${timerSaved}`, timerSecret, "Bearer wrong"]) check("refused: " + String(bad).slice(0, 20), (await runWith(bad)) === 401);
timerSaved = null;
check("no timer set up: refused", (await runWith(`Bearer ${timerSecret}`)) === 401);
timerSaved = "";
check("empty fingerprint: refused", (await runWith(`Bearer ${timerSecret}`)) === 401);

console.error = quiet;
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
