// Which outages a weekly report counts. Run: node scripts/test-weekly-report.mjs
// Runs the real report code against an in-memory database.
import path from "node:path";
import jitiPkg from "jiti";
const root = path.resolve(import.meta.dirname, "..");
const { buildWeeklyReportForUser } = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") }, cache: false })("../src/lib/reports/weekly.ts");

let passed = 0, failed = 0;
const check = (name, ok, extra) => (ok ? passed++ : (failed++, console.log("FAIL", name, JSON.stringify(extra ?? null).slice(0, 400))));
const NOW = new Date("2026-12-28T08:00:00.000Z");
const ago = (days) => new Date(NOW - days * 86400000).toISOString();

function makeDb(tables) {
  const test = (r, k, op, v) => (op === "eq" ? String(r[k]) === v : op === "gte" ? r[k] != null && r[k] >= v : false);
  return {
    from(table) {
      const filters = []; let single = false, insert = null, head = false, range = null;
      const q = {
        select: (_c, o) => ((head = Boolean(o?.head)), q),
        insert: (v) => ((insert = v), q),
        eq: (k, v) => (filters.push((r) => r[k] === v), q),
        gte: (k, v) => (filters.push((r) => r[k] >= v), q),
        in: (k, l) => (filters.push((r) => l.includes(r[k])), q),
        is: (k, v) => (filters.push((r) => (r[k] ?? null) === v), q),
        not: () => q, order: () => q, limit: () => q,
        range: (a, b) => ((range = [a, b]), q),
        or: (e) => { const parts = e.split(",").map((p) => { const [k, op, ...v] = p.split("."); return [k, op, v.join(".")]; }); filters.push((r) => parts.some((p) => test(r, ...p))); return q; },
        maybeSingle: () => ((single = true), q), single: () => ((single = true), q),
        then: (res) => {
          if (insert) { const row = { id: "r", ...insert }; (tables[table] ||= []).push(row); return res({ data: single ? row : [row], error: null }); }
          const hit = (tables[table] || []).filter((r) => filters.every((f) => f(r)));
          const rows = range ? hit.slice(range[0], range[1] + 1) : hit;
          res({ data: head ? null : single ? (rows[0] ?? null) : rows, count: hit.length, error: null });
        },
      };
      return q;
    },
  };
}
const good = { id: "w", application_id: "a", status: "online", status_code: 200, response_time: 40, checked_at: ago(1) };
const bad = { id: "h", application_id: "a", status: "unhealthy", status_code: 503, error_message: "x", checked_at: ago(1) };
const run = async ({ site = [], backend = [], health = [bad] } = {}) => {
  const row = (i) => ({ id: "i", application_id: "a", user_id: "u", ...i });
  const { report, error } = await buildWeeklyReportForUser(makeDb({ applications: [{ id: "a", user_id: "u", name: "Shop", url: "https://s.app" }], monitoring_checks: [good], health_check_results: health, monitoring_incidents: site.map(row), health_check_incidents: backend.map(row) }), "u", NOW);
  if (error) throw new Error(error);
  return { n: report.downtime_incidents, over: report.recovery_events, first: report.recommended_actions[0] };
};
let r = await run({ backend: [{ status: "open", started_at: ago(20), resolved_at: null }] });
check("began weeks ago, still down: counted, not over", r.n === 1 && r.over === 0 && r.first.includes("still down"), r);
r = await run({ site: [{ status: "resolved", started_at: ago(9), resolved_at: ago(2) }] });
check("began earlier, ended this week: counted, over", r.n === 1 && r.over === 1 && r.first.includes("went down this week"), r);
r = await run({ site: [{ status: "resolved", started_at: ago(20), resolved_at: ago(9) }] });
check("over before the week: not counted", r.n === 0, r);
r = await run({ site: [{ status: "resolved", started_at: ago(3), resolved_at: ago(2) }], backend: [{ status: "open", started_at: ago(1), resolved_at: null }] });
check("one of each this week", r.n === 2 && r.over === 1, r);
r = await run({ backend: [{ status: "open", started_at: ago(20), resolved_at: null }], health: [] });
check("check turned off long ago: not counted", r.n === 0, r);
r = await run();
check("quiet week", r.n === 0 && !/down/.test(r.first), r);
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
