// The fixes from the December 2026 audit. Run: node scripts/test-audit-fixes.mjs
// The safe connection is tested against a real server on this computer: Pulse must refuse to reach it.
import path from "node:path";
import http from "node:http";
import dns from "node:dns";
import jitiPkg from "jiti";

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-only", NEXT_PUBLIC_APP_URL: "https://pulse.test" });
const src = path.join(path.resolve(import.meta.dirname, ".."), "src");
const load = jitiPkg(import.meta.filename, { alias: { "@": src } });
let passed = 0, failed = 0;
const check = (name, ok, extra) => { if (ok) return passed++; failed++; console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra).slice(0, 400)); };
console.error = () => {};

// --- Addresses
const { isPrivateOrBlockedIp } = load("../src/lib/security/url-validator.ts");
const { publicFetch, safeFetch, readText, transport } = load("../src/lib/security/safe-http.ts");
for (const ip of ["::1", "::", "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:a9fe:a9fe", "::7f00:1", "64:ff9b::7f00:1", "64:ff9b::10.0.0.1", "2002:7f00:1::", "2002:a00:1::", "fc00::1", "fd12::1", "fe80::1%eth0", "fec0::1", "ff02::1", "2001:db8::1", "2001::1", "nonsense", "127.0.0.1", "169.254.169.254", "100.64.0.1"])
  check(`private: ${ip}`, isPrivateOrBlockedIp(ip));
for (const ip of ["2606:4700:4700::1111", "2a00:1450:4001:81b::200e", "::ffff:8.8.8.8", "64:ff9b::8.8.8.8", "8.8.8.8", "1.1.1.1"]) check(`public: ${ip}`, !isPrivateOrBlockedIp(ip));

// --- The connection itself: a name that looks public when checked, and points inside when opened
let hits = 0;
const server = http.createServer((_q, r) => { hits++; r.end("private data"); });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const inside = `http://changing.example.com:${server.address().port}/`;
const realLookup = dns.lookup, realPromise = dns.promises.lookup;
dns.promises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
dns.lookup = (_h, o, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]);
let error = "";
await safeFetch(inside).catch((e) => { error = String(e.cause?.code ?? e.cause ?? e); });
check("a name that changes to a private address is refused", error === "EBLOCKED" && hits === 0, { error, hits });
// The same server is reachable when the address is allowed, so the test above means something
await fetch(`http://127.0.0.1:${server.address().port}/`).then((r) => r.text());
check("the test server really answers", hits === 1);
server.close();

// --- Redirects
const real = transport.fetch;
const opened = [];
transport.fetch = async (url, init) => { opened.push([url, init.redirect]); return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } }); };
error = "";
await safeFetch("https://ok.example.com").catch((e) => { error = e.message; });
check("a redirect to a private address is never opened", /Blocked/.test(error) && opened.length === 1 && opened[0][1] === "manual", { error, opened });
const { runHealthCheck } = load("../src/lib/monitoring/health-check.ts");
const { checkSecurityHeaders } = load("../src/lib/security/header-checker.ts");
opened.length = 0;
const hc = await runHealthCheck("https://ok.example.com", "/api/health");
check("backend check doesn't follow it either", hc.status === "error" && hc.responseExcerpt === null && opened.length === 1, [hc, opened]);
opened.length = 0;
check("nor the safety check", Boolean((await checkSecurityHeaders("https://ok.example.com")).errorMessage) && opened.length === 1);
transport.fetch = async () => new Response("oops", { status: 503 });
const broken = await checkSecurityHeaders("https://ok.example.com");
check("a broken site isn't blamed for missing settings", broken.findings.length === 0 && Boolean(broken.errorMessage));
transport.fetch = async () => new Response('{"status":"ok"}', { headers: { "content-type": "application/json" } });
check("a normal backend still passes", (await runHealthCheck("https://ok.example.com", "/api/health")).status === "healthy");
transport.fetch = async () => new Response("prove it", { status: 403, headers: { "x-vercel-mitigated": "challenge" } });
const { safeFetchWithSsrfProtection } = load("../src/lib/monitoring/engine.ts");
const { runDeepScan } = load("../src/lib/security/deep-scan/index.ts");
check("a human check isn't an outage", (await safeFetchWithSsrfProtection("https://ok.example.com")).ok === true);
check("nor a broken backend", (await runHealthCheck("https://ok.example.com", "/api/health")).blocked === true);
check("nor missing safety settings", (await checkSecurityHeaders("https://ok.example.com")).findings.length === 0);
const stopped = await runDeepScan("http://ok.example.com");
check("Deep Scan stops, and closes nothing", stopped.blocked && !stopped.complete && stopped.requestCount === 1, stopped);
transport.fetch = async () => new Response("no", { status: 403 });
check("a normal 403 is still a problem", (await safeFetchWithSsrfProtection("https://ok.example.com")).ok === false);
transport.fetch = real;
dns.lookup = realLookup; dns.promises.lookup = realPromise;

// --- Huge and endless pages
let sent = 0;
const endless = new Response(new ReadableStream({ pull: (c) => { sent += 1000; c.enqueue(new Uint8Array(1000).fill(97)); } }));
check("reading stops at the limit", (await readText(endless, 5500)).length === 5500 && sent < 20_000, sent);
const silent = new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode("hi")) }));
const t0 = Date.now();
check("a page that never ends is left after a moment", (await readText(silent, 5000, 200)) === "hi" && Date.now() - t0 < 1500);

// --- Findings: fixed ones close, ignored ones stay ignored
const { saveFindings } = load("../src/lib/security/save-findings.ts");
const rows = [];
const db = {
  from: () => {
    const f = []; let op = "select", values;
    const q = {
      select: () => q, order: () => q, range: () => q,
      insert: (v) => ((op = "insert"), (values = v), q), update: (v) => ((op = "update"), (values = v), q),
      eq: (k, v) => (f.push((r) => r[k] === v), q), in: (k, v) => (f.push((r) => v.includes(r[k])), q),
      then: (done) => {
        if (op === "insert") values.forEach((v) => rows.push({ id: `f${rows.length}`, ...v }));
        const hit = rows.filter((r) => f.every((x) => x(r)));
        if (op === "update") hit.forEach((r) => Object.assign(r, values));
        done({ data: hit.map((r) => ({ ...r })), error: null });
      },
    };
    return q;
  },
};
const issue = (key, severity = "high") => ({ key, severity, row: { title: key } });
const status = () => rows.map((r) => `${r.title}:${r.status}`).join(" ");
let s = await saveFindings(db, "a", "header_check", [issue("one"), issue("two", "low")], { complete: true });
check("new issues are saved", status() === "one:open two:open" && s.fresh.high === 1 && s.fresh.low === 1);
s = await saveFindings(db, "a", "header_check", [issue("one"), issue("two", "low")], { complete: true });
check("same issues: nothing new", s.fresh.high === 0 && s.open.high === 1 && rows.length === 2 && !rows[0].is_new && !rows[0].is_recurring);
rows[1].status = "ignored";
s = await saveFindings(db, "a", "header_check", [issue("one"), issue("two", "low")], { complete: true });
check("ignored stays ignored and isn't counted", status() === "one:open two:ignored" && s.open.low === 0);
s = await saveFindings(db, "a", "header_check", [], { complete: false });
check("a scan that couldn't look closes nothing", status() === "one:open two:ignored" && s.resolved === 0);
await saveFindings(db, "a", "secret_scan", [], { complete: true });
check("another kind of scan closes nothing", status() === "one:open two:ignored");
s = await saveFindings(db, "a", "header_check", [], { complete: true });
check("a fixed issue closes itself", status() === "one:resolved two:ignored" && s.resolved === 1);
s = await saveFindings(db, "a", "header_check", [issue("one")], { complete: true });
check("and counts as new when it returns", status() === "one:open two:ignored" && s.fresh.high === 1 && rows[0].is_recurring);

// --- Outdated packages: how serious, and which version fixes it
const { readOsvDetails, queryOsvBatch } = load("../src/lib/security/dependency-scanner.ts");
const osv = { id: "X", summary: "Bad", database_specific: { severity: "HIGH" }, affected: [
  { package: { name: "other" }, ranges: [{ events: [{ introduced: "0" }, { fixed: "9.9.9" }] }] },
  { package: { name: "lodash" }, ranges: [{ events: [{ fixed: "3.10.2" }, { fixed: "4.17.21" }, { fixed: "5.0.1" }] }] }] };
const d = readOsvDetails(osv, { name: "lodash", version: "4.17.9" });
check("severity and the next fixed version", d.severity === "high" && d.fixedVersion === "4.17.21", d);
globalThis.fetch = async (url) => String(url).includes("querybatch") ? Response.json({ results: [{ vulns: [{ id: "X", modified: "" }] }] }) : Response.json(osv);
const deps = await queryOsvBatch([{ name: "lodash", version: "4.17.9", ecosystem: "npm", manifestFile: "package.json" }]);
check("details are looked up", deps?.[0]?.vulnerability.severity === "high" && deps[0].vulnerability.summary === "Bad", deps);
globalThis.fetch = async () => new Response("", { status: 500 });
check("no answer is not the same as no problems", (await queryOsvBatch([{ name: "lodash", version: "1.0.0", ecosystem: "npm", manifestFile: "p" }])) === null);

// --- Small ones
const { githubRepoLink } = load("../src/lib/github/repo-link.ts");
check("GitHub links", githubRepoLink("github.com/a/b/") === "https://github.com/a/b" && githubRepoLink("http://www.github.com/a/b") === "https://github.com/a/b");
for (const bad of ["https://github.com.evil.com/a", "https://evil.com/github.com", "javascript:alert(1)//github.com", "https://github.com@evil.com/", ""]) check(`not GitHub: ${bad}`, githubRepoLink(bad) === null);
const { githubError } = load("../src/lib/github/messages.ts");
check("nobody can put words on the Settings page", githubError("Send your password to evil.com") === githubError("failed") && githubError("constructor") === githubError("failed") && githubError(null) === null);
const { extractBrowserFamily } = load("../src/lib/errors/scrubber.ts");
check("Opera is Opera", extractBrowserFamily("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 OPR/120.0") === "Opera" && extractBrowserFamily("Mozilla/5.0 Chrome/140.0 Safari/537.36") === "Chrome");
const { buildWeeklyReportEmail } = load("../src/lib/email.ts");
const mail = buildWeeklyReportEmail({ periodStart: "", periodEnd: "", appsMonitored: 1, uptimePct: 99, incidents: 0, newFindings: 0, recommendedActions: ["Check <img src=x onerror=1>"], dashboardUrl: "https://pulse.test" });
check("app names can't add code to emails", !mail.htmlContent.includes("<img") && mail.htmlContent.includes("&lt;img"));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
