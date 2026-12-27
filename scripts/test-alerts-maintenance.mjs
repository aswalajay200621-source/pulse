// Slack/Discord alerts and maintenance windows. Run: node scripts/test-alerts-maintenance.mjs
// No network: fetch is replaced, so nothing is sent to Slack or Discord.
import path from "node:path";
import jitiPkg from "jiti";

const root = path.resolve(import.meta.dirname, "..");
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const ch = load("../src/lib/alerts/channels.ts");
const { createAlert, emailEnabled } = load("../src/lib/alerts/create.ts");
const mw = load("../src/lib/monitoring/maintenance.ts");

let failed = 0;
let passed = 0;
function check(name, ok) {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", name);
  }
}

const SLACK = "https://hooks.slack.com/services/T000/B000/abcDEF123";
const DISCORD = "https://discord.com/api/webhooks/123456789012345678/abcDEF_ghi-JKL123456789";

// --- Which URLs are allowed (this is what stops the server calling other hosts) ---
check("slack ok", ch.isValidWebhook("slack", SLACK));
check("discord ok", ch.isValidWebhook("discord", DISCORD));
check("discordapp ok", ch.isValidWebhook("discord", DISCORD.replace("discord.com", "discordapp.com")));
for (const bad of [
  "", "http://hooks.slack.com/services/T/B/x", "https://hooks.slack.com.evil.com/services/T/B/x",
  "https://evil.com/https://hooks.slack.com/services/T/B/x", "https://hooks.slack.com@evil.com/services/T/B/x",
  "https://hooks.slack.com/services/T/B/x?u=1", "https://hooks.slack.com/services/../../x", "https://169.254.169.254/latest", DISCORD, SLACK + "\n",
]) check("slack rejects " + JSON.stringify(bad), !ch.isValidWebhook("slack", bad));
for (const bad of [SLACK, "https://discord.com/api/webhooks/1/x", "https://evildiscord.com/api/webhooks/123456789/abcDEF_ghi-JKL123456789", DISCORD + "/../x"])
  check("discord rejects " + bad, !ch.isValidWebhook("discord", bad));

// --- Messages: hostile error text must not ping people or hide links ---
const evil = { title: "<!channel> @everyone [click](https://evil.com)", description: "<https://evil.com|Pulse login> **x** `y`", severity: "high", appName: "<!here>", link: "https://pulse.test/a" };
const slack = ch.buildSlackPayload(evil).text;
check("slack: no raw mention", !slack.includes("<!"));
check("slack: only our link", (slack.match(/<http/g) || []).length === 1 && slack.includes("<https://pulse.test/a|Open in Pulse>"));
const discord = ch.buildDiscordPayload(evil);
check("discord: mentions off", Array.isArray(discord.allowed_mentions.parse) && discord.allowed_mentions.parse.length === 0);
check("discord: masked link escaped", !discord.embeds[0].title.includes("[click]("));
check("long text is cut", ch.buildSlackPayload({ ...evil, description: "a".repeat(5000) }).text.length < 1200);

check("severity filter", ch.meetsMinSeverity("critical", "high") && ch.meetsMinSeverity("low", "low") && !ch.meetsMinSeverity("medium", "high") && !ch.meetsMinSeverity("low", "medium"));

// --- Sending ---
const realFetch = globalThis.fetch;
const reply = (status) => { globalThis.fetch = async () => new Response("", { status }); };
reply(200);
check("send ok", (await ch.sendToChannel("slack", SLACK, evil)).ok);
reply(404);
const gone = await ch.sendToChannel("discord", DISCORD, evil);
check("dead webhook: clear message, no secret", !gone.ok && /no longer exists/.test(gone.error) && !gone.error.includes("abcDEF"));
globalThis.fetch = async () => { throw new Error("connect failed " + SLACK); };
const down = await ch.sendToChannel("slack", SLACK, evil);
check("network error: no throw, no secret", !down.ok && !down.error.includes("abcDEF"));
let called = false;
globalThis.fetch = async () => { called = true; return new Response(""); };
await ch.sendToChannel("slack", "https://evil.com/x", evil);
check("bad host is never contacted", !called);

// --- createAlert end to end, with a fake database behind fetch ---
async function scenario({ channels, severity = "critical", webhookStatus = 200, dbDown = false }) {
  const posts = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (url.includes("/rest/v1/")) {
      if (dbDown) throw new Error("db down");
      const row = url.includes("notification_channels") ? channels : { name: "My App" };
      return new Response(JSON.stringify(row ? [row] : []), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    posts.push({ url, body: JSON.parse(init.body) });
    return new Response("", { status: webhookStatus });
  };
  const inserted = [];
  const client = { from: () => ({ insert: async (row) => (inserted.push(row), { error: null }) }) };
  const res = await createAlert(client, { user_id: "u1", application_id: "a1", severity, title: "My App is down", description: "Timeout" });
  return { posts, inserted, res };
}
const quiet = console.error;
console.error = () => {};
let r = await scenario({ channels: { slack_webhook_url: SLACK, discord_webhook_url: DISCORD, min_severity: "low" } });
check("alert saved and sent to both", r.res.ok && r.inserted.length === 1 && r.posts.length === 2);
check("message has app name and link", r.posts[0].body.text.includes("My App") && r.posts[0].body.text.includes("/dashboard/applications/a1"));
r = await scenario({ channels: { slack_webhook_url: SLACK, discord_webhook_url: null, min_severity: "high" }, severity: "low" });
check("below the chosen level: saved, not sent", r.inserted.length === 1 && r.posts.length === 0);
r = await scenario({ channels: null });
check("no channels: saved, not sent", r.inserted.length === 1 && r.posts.length === 0);
r = await scenario({ channels: { slack_webhook_url: SLACK, discord_webhook_url: null, min_severity: "low" }, webhookStatus: 500 });
check("Slack down: alert still saved", r.res.ok && r.inserted.length === 1);
r = await scenario({ dbDown: true });
check("channel lookup fails: alert still saved", r.res.ok && r.inserted.length === 1);
globalThis.fetch = realFetch;

// --- A real error report, from the app to Slack ---
const { NextRequest } = load("next/server");
const ingest = load("../src/app/api/ingest/error/route.ts");
async function report({ group = null, count = 0, outage = false, message = "Cannot read properties of undefined (reading 'id')" }) {
  const saved = [];
  let slack = null;
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (!url.includes("/rest/v1/")) {
      slack = JSON.parse(init.body).text;
      return new Response("ok");
    }
    const table = url.split("/rest/v1/")[1].split("?")[0];
    const method = init?.method ?? "GET";
    if (table === "alerts") saved.push(JSON.parse(init.body));
    const rows = {
      ingest_keys: { id: "k", application_id: "a1", user_id: "u1", allowed_origins: [], revoked_at: null },
      error_groups: method === "GET" ? group : { id: "g" },
      notification_channels: { slack_webhook_url: SLACK, discord_webhook_url: null, min_severity: "low" },
      applications: { name: "Shop" },
    };
    const row = rows[table];
    const single = String(new Headers(init?.headers).get("accept")).includes("pgrst.object");
    return new Response(method === "HEAD" ? null : JSON.stringify(single ? row : row ? [row] : []), { status: 200, headers: { "Content-Type": "application/json", "Content-Range": `0-0/${table.endsWith("_incidents") ? Number(outage) : count}` } });
  };
  const res = await ingest.POST(new NextRequest("https://pulse.test/api/ingest/error", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-pulse-key": "pk_test" },
    body: JSON.stringify({ name: "TypeError", message, stack: "TypeError: x\n at a (b.js:1:1)", route: "/checkout" }),
  }));
  return { status: res.status, slack, saved };
}
const old = { id: "g", count_total: 9, count_24h: 9, status: "open", first_seen: new Date().toISOString(), severity: "medium", alerted_new_at: null, alerted_thresholds: {} };
let e = await report({});
if (process.argv.includes("--show")) console.log(e.slack);
check("new error: Slack names the error, page and meaning", e.status === 202 && e.slack.includes("New error: TypeError: Cannot read properties") && e.slack.includes("on /checkout") && e.slack.includes("What it means:"), e);
check("link opens the Errors tab, tab isn't saved", e.slack.includes("/dashboard/applications/a1?tab=errors") && e.saved.length === 1 && !("tab" in e.saved[0]), e);
e = await report({ group: old, count: 9 });
check("tenth time: says how often", e.slack?.includes("happened 10 times in 24 hours: TypeError"), e);
e = await report({ group: { ...old, status: "resolved" }, count: 2 });
check("fixed error returns", e.slack?.includes("An error came back: TypeError"), e);
e = await report({ outage: true });
check("error during a known outage: saved, not sent again", e.saved.length === 1 && e.slack === null && e.saved[0].description.includes("during the outage") && !("sideEffect" in e.saved[0]), e);
e = await report({ message: "<!channel> hello" });
check("error text can't ping a channel", e.slack && !e.slack.includes("<!channel>"), e);
globalThis.fetch = realFetch;

// --- Email switch ---
const prefs = (row) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) });
check("email on by default", await emailEnabled(prefs(null), "u"));
check("email off is respected", !(await emailEnabled(prefs({ email_enabled: false, weekly_report_enabled: true }), "u")));
check("weekly is separate", await emailEnabled(prefs({ email_enabled: false, weekly_report_enabled: true }), "u", "weekly"));

// --- Maintenance windows ---
const now = Date.parse("2026-12-21T10:00:00Z");
const at = (h) => new Date(now + h * 3_600_000).toISOString();
const valid = (title, s, e) => mw.validateWindow({ title, startsAt: s, endsAt: e }, now);
check("valid window", valid("DB upgrade", at(1), at(2)) === null);
check("already started is fine", valid("DB upgrade", at(-1), at(1)) === null);
check("short name", valid("x", at(1), at(2)) !== null);
check("end before start", valid("DB upgrade", at(2), at(1)) !== null);
check("in the past", valid("DB upgrade", at(-3), at(-1)) !== null);
check("too long", valid("DB upgrade", at(0), at(24 * 8)) !== null);
check("bad date", valid("DB upgrade", "nope", at(1)) !== null);
check("states", mw.windowState({ starts_at: at(1), ends_at: at(2) }, now) === "upcoming" && mw.windowState({ starts_at: at(-1), ends_at: at(1) }, now) === "active" && mw.windowState({ starts_at: at(-2), ends_at: at(0) }, now) === "past");
const db = (result) => { const q = { select: () => q, lte: () => q, gt: () => q, eq: () => q, then: (ok) => ok(result) }; return { from: () => q }; };
const active = await mw.getActiveMaintenance(db({ data: [{ application_id: "a", user_id: "owner" }], error: null }));
check("owner's window counts, a stranger's doesn't", active.has("a:owner") && !active.has("a:stranger"));
check("lookup failure keeps monitoring on", (await mw.getActiveMaintenance(db({ data: null, error: { message: "x" } }))).size === 0);
console.error = quiet;

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
