// How checks are grouped on the response chart. Run: node scripts/test-response-buckets.mjs
import jitiPkg from "jiti";
const { bucketResponses } = jitiPkg(import.meta.filename)("../src/lib/monitoring/response-buckets.ts");

let failed = 0;
const check = (name, ok, extra) => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, ok || extra === undefined ? "" : JSON.stringify(extra));
};
const NOW = Date.parse("2026-12-22T10:00:00Z");
const series = (days, ms = () => 50) => {
  const n = days * 144;
  return Array.from({ length: n }, (_, i) => ({ at: new Date(NOW - (n - 1 - i) * 600_000).toISOString(), ms: ms(i) }));
};
const sum = (b, k) => b.reduce((s, x) => s + x[k], 0);

check("no checks", bucketResponses([]).length === 0);
const day = bucketResponses(series(1, (i) => (i === 5 ? null : 50)));
check("24h: every check on its own", day.length === 144 && day[5].ms === null && day[5].failed === 1);

const week = bucketResponses(series(7, (i) => (i === 500 ? 900 : i === 501 ? null : 50)));
check("7d: grouped by hour, no check lost", week.length <= 169 && sum(week, "total") === 1008, week.length);
check("7d: a spike and a failure stay visible", Math.max(...week.map((b) => b.slowest?.ms ?? 0)) === 900 && sum(week, "failed") === 1);
check("7d: one spike doesn't move the usual time", week.every((b) => b.ms === 50));

const month = bucketResponses(series(30));
check("30d: grouped by 4 hours, covers the whole period", month.length <= 181 && sum(month, "total") === 4320 && NOW - month[0].start > 29.9 * 86_400_000, month.length);
check("a group where everything failed has no time", bucketResponses(series(7, () => null)).every((b) => b.ms === null && b.slowest === null && b.failed === b.total));
check("groups start on the reader's hour (India, +5:30)", bucketResponses(series(7), 5.5 * 3_600_000).every((b) => (b.start + 5.5 * 3_600_000) % 3_600_000 === 0));

// A failing backend must not pull the website's figures down
const { splitMonitoringStats, mergeAppMonitoringData } = jitiPkg(import.meta.filename)("../src/lib/monitoring/stats.ts");
const at = (min) => new Date(NOW - min * 60_000).toISOString();
const merged = mergeAppMonitoringData(
  [{ id: "w1", status: "online", response_time: 50, checked_at: at(2) }, { id: "w2", status: "online", response_time: 60, checked_at: at(12) }],
  [{ id: "h1", status: "unhealthy", checked_at: at(1) }, { id: "h2", status: "healthy", checked_at: at(11) }]
);
const split = splitMonitoringStats(merged.checks, "24h", NOW);
check("website uptime ignores backend failures", split.website.uptimePercentage === 100 && split.website.latestCheck.id === "w1", split.website);
check("backend has its own uptime", split.backend.uptimePercentage === 50 && split.backend.latestCheck.status === "down", split.backend);

process.exit(failed ? 1 : 0);
