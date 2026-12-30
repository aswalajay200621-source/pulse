// Alerts when an app gets slow. Run: node scripts/test-slow-alerts.mjs
// Runs the real code against an in-memory database. Nothing leaves this computer.
import path from "node:path";
import crypto from "node:crypto";
import jitiPkg from "jiti";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test-project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
delete process.env.BREVO_API_KEY;
delete process.env.TELEGRAM_BOT_TOKEN;
const root = path.resolve(import.meta.dirname, "..");
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") }, cache: false });

let passed = 0, failed = 0;
const check = (name, ok, extra) => (ok ? passed++ : (failed++, console.log("FAIL", name, JSON.stringify(extra ?? null).slice(0, 600))));

let tables = {}, spots = [], refuseAlerts = false, rpcArgs = null;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input?.url ?? input));
  if (!url.pathname.startsWith("/rest/v1/")) return Response.json({ id: "u1", email: "owner@example.com" });
  const table = url.pathname.split("/").pop();
  const method = init.method ?? "GET";
  if (url.pathname.includes("/rpc/")) { rpcArgs = JSON.parse(init.body); return Response.json(spots); }
  if (table === "alerts" && method === "POST" && refuseAlerts) return Response.json({ message: "no" }, { status: 500 });
  const rows = (tables[table] ||= []);
  const one = (r, k, v) => { const [op, ...x] = v.split("."); const val = x.join("."); return op === "eq" ? String(r[k]) === val : op === "neq" ? String(r[k]) !== val : op === "is" ? (r[k] ?? null) === null : op === "gte" ? r[k] != null && r[k] >= val : true; };
  const match = (r) => [...url.searchParams].every(([k, v]) => {
    if (["select", "order", "limit", "columns"].includes(k)) return true;
    if (k === "or") return v.slice(1, -1).split(",").some((p) => { const [col, ...x] = p.split("."); return one(r, col, x.join(".")); });
    return one(r, k, v);
  });
  let out = [];
  if (method === "POST") for (const row of [JSON.parse(init.body)].flat()) {
    if (table === "slow_spells" && rows.some((r) => r.application_id === row.application_id && r.kind === row.kind && !r.resolved_at)) return Response.json({ code: "23505", message: "duplicate" }, { status: 409 });
    const saved = { id: crypto.randomUUID(), resolved_at: null, ...row }; rows.push(saved); out.push(saved);
  } else if (method === "DELETE") tables[table] = rows.filter((r) => !match(r));
  else { out = rows.filter(match); if (method === "PATCH") out.forEach((r) => Object.assign(r, JSON.parse(init.body))); }
  const single = String(new Headers(init.headers).get("accept")).includes("pgrst.object");
  if (single && !out.length) return Response.json({ code: "PGRST116", details: "0 rows", message: "" }, { status: 406 });
  return new Response(method === "HEAD" ? null : JSON.stringify(single ? out[0] : out), { status: 200, headers: { "Content-Type": "application/json", "Content-Range": "0-0/0" } });
};
console.error = () => {};
const { checkSlowApps } = load("../src/lib/monitoring/slow.ts");
const { createAdminClient } = load("../src/lib/supabase/admin.ts");
const admin = createAdminClient();

const app = { application_id: "a1", user_id: "u1", name: "Shop", url: "https://shop.test" };
const site = (o) => ({ ...app, kind: "site", target: "", samples: 7, slow: 0, failed: 0, last_slow: false, typical_ms: 300, ...o });
const SLOW = site({ slow: 6, last_slow: true, typical_ms: 2340 });
const page = (target, typical_ms, o) => ({ ...app, kind: "page", target, samples: 20, slow: 0, failed: 0, last_slow: null, typical_ms, ...o });
const data = (target, typical_ms) => page(target, typical_ms, { kind: "data" });
let now;
const reset = () => { tables = {}; spots = []; refuseAlerts = false; now = Date.parse("2026-12-31T10:00:00Z"); };
const run = async (s, minutes = 5, maintenance = new Set()) => { now += minutes * 60000; spots = s; return checkSlowApps(admin, maintenance, now); };
const titles = () => (tables.alerts ?? []).map((a) => a.title).join(" | ");
const last = () => tables.alerts.at(-1).description;

reset();
await run([SLOW]);
check("slow: one clear alert", titles() === "Shop is slow" && last().includes("about 2.3 seconds") && tables.alerts[0].severity === "medium", tables.alerts);
await run([SLOW]); await run([site({ slow: 3 })]);
check("still slow or unsure: quiet", titles() === "Shop is slow");
check("asks to measure open apps too", rpcArgs.p_open.join() === "a1", rpcArgs);
await run([site()], 110);
check("fast again: says so once", titles() === "Shop is slow | Shop is fast again" && last().includes("about 0.3 seconds") && last().includes("2 hours ago"), tables.alerts);
await run([site()]);
await run([SLOW]); await run([site()]);
check("slow again the same day: quiet both times", titles() === "Shop is slow | Shop is fast again", titles());
await run([SLOW], 25 * 60);
check("a day later: tells again", titles().endsWith("again | Shop is slow"), titles());

reset();
await run([site({ slow: 6, last_slow: true, failed: 1 })]); await run([site({ slow: 4, last_slow: true })]); await run([site({ slow: 5, last_slow: false })]);
check("outage, a few slow checks or already over: no alert", !tables.alerts?.length, tables.alerts);
await run([SLOW], 5, new Set(["a1:u1"]));
check("planned maintenance: no alert", !tables.alerts?.length);

reset();
await Promise.all([run([SLOW], 0), run([SLOW], 0)]);
check("two runs at once: one alert", titles() === "Shop is slow", titles());

reset(); refuseAlerts = true;
await run([SLOW]);
check("not saved: forgotten, not silent", !tables.slow_spells.length);
refuseAlerts = false; await run([SLOW]);
check("and tried again", titles() === "Shop is slow");
refuseAlerts = true; await run([site()]); refuseAlerts = false; await run([site()]);
check("the good news is tried again too", titles() === "Shop is slow | Shop is fast again", titles());

reset();
await run([page("/", 5200), data("GET /api/banks", 3500), page("/fast", 900)]);
check("slow for visitors", titles() === "Shop loads slowly for visitors" && last().startsWith('The home page: 1 in 4 visits waited 5.2 seconds or more. Loading data from "/api/banks": 1 in 4 visits waited 3.5 seconds or more.') && !last().includes("/fast"), tables.alerts);
await run([page("/", 1000)]);
check("one page not visited since: no claim", titles() === "Shop loads slowly for visitors");
await run([page("/", 1000), data("GET /api/banks", 200)]);
check("all fast again", titles().endsWith("Shop loads fast again for visitors"), titles());

reset();
await run([page("/", 5200)]); await run([], 25 * 60);
check("no visits for a day: closed quietly", titles() === "Shop loads slowly for visitors" && tables.slow_spells[0].resolved_at);

reset();
await run([SLOW, page("/", 6000)]); await run([site(), page("/", 6000)]); await run([page("/", 6000)], 60);
check("a slow site isn't reported twice", titles() === "Shop is slow | Shop is fast again", titles());
await run([page("/", 6000)], 6 * 60);
check("still slow for visitors hours later: told", titles().endsWith("Shop loads slowly for visitors"), titles());

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
