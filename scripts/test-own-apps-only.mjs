// Nobody can claim, scan or connect what isn't theirs, and search works. Run: node scripts/test-own-apps-only.mjs
// Real code against an in-memory database. fetch is replaced: nothing leaves.
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import jitiPkg from "jiti";
const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "src");
let passed = 0, failed = 0;
const check = (name, ok, extra) => { if (ok) return passed++; failed++; console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra).slice(0, 400)); };

// --- Stand-ins for the signed-in user's client, the server's client, the site visit and the scanner
const fakes = fs.mkdtempSync(path.join(os.tmpdir(), "pulse-fakes-"));
const fake = (name, code) => { const p = path.join(fakes, name + ".js"); fs.writeFileSync(p, code); return p; };
const g = (globalThis.__t = { tables: {}, writes: [], onVerify: () => {}, verified: true, failFindings: false });
function client(who) {
  const from = (table) => {
    const filters = []; let op = "select", values, one = false;
    const q = {
      delete: () => ((op = "delete"), q), like: (k, v) => (filters.push((r) => String(r[k]).startsWith(v.replace("%", ""))), q),
      select: () => q, order: () => q, limit: () => q, gte: () => q, range: () => q, lt: (k, v) => (filters.push((r) => r[k] < v), q), in: (k, v) => (filters.push((r) => v.includes(r[k])), q),
      insert: (v) => ((op = "insert"), (values = v), q), update: (v) => ((op = "update"), (values = v), q), upsert: (v) => ((op = "upsert"), (values = v), q),
      eq: (k, v) => (filters.push((r) => r[k] === v), q), maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (resolve) => {
        const rows = (g.tables[table] ||= []);
        if (op !== "select") g.writes.push(`${who} ${op} ${table}`);
        // What the database refuses to a signed-in user after migration 31 (findings: always)
        if (who === "user" && op !== "select" && ["domain_verifications", "deep_scans", "security_findings"].includes(table)) return resolve({ data: null, error: { message: "permission denied" } });
        if (table === "security_findings" && g.failFindings) return resolve({ data: null, error: { message: "down" } });
        if (op === "insert" || op === "upsert") { const added = [values].flat().map((v, i) => ({ id: `r${rows.length + i + 1}`, ...v })); rows.push(...added); return resolve({ data: one ? added[0] : added, error: null }); }
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (op === "delete") g.tables[table] = rows.filter((r) => !hit.includes(r));
        if (op === "update") hit.forEach((r) => Object.assign(r, values));
        resolve({ data: one ? (hit[0] ? { ...hit[0] } : null) : hit, count: hit.length, error: null });
      },
    };
    return q;
  };
  return { from, auth: { getUser: async () => ({ data: { user: { id: "me" } }, error: null }) } };
}
g.client = client;
const alias = {
  "@/lib/supabase/server": fake("server", "exports.createClient = async () => globalThis.__t.client('user');"),
  "@/lib/supabase/admin": fake("admin", "exports.createAdminClient = () => globalThis.__t.client('server');"),
  "@/lib/security/deep-scan/domain-verify": fake("verify", "exports.generateVerificationToken = () => 'tok'; exports.verifyDomainOwnership = async () => { globalThis.__t.onVerify(); return { verified: globalThis.__t.verified, error: 'no' }; };"),
  "@/lib/security/deep-scan": fake("scan", "exports.runDeepScan = async () => ({ requestCount: 3, settingsRead: true, settings: globalThis.__t.settings || [], findings: [{ severity: 'high', title: 'T', evidence: 'e', affectedUrl: 'u', ruleId: 'r', findingKey: 'k' }], complete: true });"),
  "@/lib/security/deep-scan/save": path.join(src, "lib/security/deep-scan/save.ts"),
  "@": src,
};
const require = createRequire(import.meta.url);
require("next/cache");
require.cache[require.resolve("next/cache")].exports = { revalidatePath: () => {} };
const load = jitiPkg(import.meta.filename, { alias, cache: false });
const ds = load("../src/app/actions/deep-scan.ts");
const reset = () => { g.tables = { applications: [{ id: "mine", user_id: "me", url: "https://mine.example" }, { id: "theirs", user_id: "other", url: "https://theirs.example" }] }; g.writes = []; g.onVerify = () => {}; g.verified = true; g.failFindings = false; };

reset();
check("can't start proving someone else's app", Boolean((await ds.initDomainVerification("theirs")).error) && !g.tables.domain_verifications?.length);
check("can't consent for someone else's app", Boolean((await ds.recordScanConsent("theirs")).error) && !g.writes.length, g.writes);
check("own app: the server saves it", (await ds.initDomainVerification("mine")).verification?.token === "tok" && g.writes.join() === "server insert domain_verifications", g.writes);
check("not verified yet: no scan", /verified/.test((await ds.triggerDeepScan("mine")).error));
g.verified = false;
check("wrong code: not verified", (await ds.checkDomainVerification("mine", "dns_txt")).verified === false && !g.tables.domain_verifications[0].verified_at);
g.verified = true;
g.onVerify = () => { g.tables.applications[0].url = "https://theirs.example"; };
check("address swapped during the check: not verified", (await ds.checkDomainVerification("mine", "dns_txt")).verified === false && g.tables.domain_verifications[0].verified_at === null, g.tables.domain_verifications);
g.onVerify = () => {}; g.tables.applications[0].url = "https://mine.example";
check("verified", (await ds.checkDomainVerification("mine", "dns_txt")).verified === true && Boolean(g.tables.domain_verifications[0].verified_at));
check("consent is still needed", /consent/i.test((await ds.triggerDeepScan("mine")).error));
await ds.recordScanConsent("mine");
const scan = await ds.triggerDeepScan("mine");
check("the scan runs and its results are really saved", scan.success && g.tables.security_findings?.length === 1 && g.tables.deep_scans[0].status === "completed" && g.tables.deep_scans[0].high_count === 1, [scan, g.tables.security_findings, g.tables.deep_scans]);

// A missing site setting is one issue, whichever scan finds it
const keep = [...g.tables.security_findings];
const row = (id, source, key, status = "open") => ({ id, application_id: "mine", source, finding_key: `mine:${key}`, severity: "medium", status });
g.settings = [{ findingKey: "header:csp", ruleId: "missing-csp", severity: "medium", title: "C", description: "d" }, { findingKey: "header:ref", ruleId: "ref", severity: "low", title: "R", description: "d" }];
g.tables.deep_scans = [];
g.tables.security_findings.push(row("n1", "header_check", "header:csp"), row("n2", "header_check", "header:ref", "ignored"), row("old", "deep_scan", "deep:header:csp"), { ...row("x", "deep_scan", "deep:header:csp"), application_id: "theirs" });
await ds.triggerDeepScan("mine");
const mine = g.tables.security_findings.filter((f) => f.application_id === "mine");
check("found by both scans: saved once", mine.filter((f) => /header:csp/.test(f.finding_key)).map((f) => f.id).join() === "n1", mine);
check("ignored by the owner: stays ignored", mine.filter((f) => /header:ref/.test(f.finding_key)).map((f) => f.status).join() === "ignored", mine);
check("other apps are left alone", g.tables.security_findings.some((f) => f.id === "x"));
check("the Deep Scan still counts it", g.tables.deep_scans[0].findings_count === 2 && g.tables.deep_scans[0].medium_count === 1, g.tables.deep_scans);
check("and still shows it, worst first", (await ds.getDeepScanState("mine")).findings.map((f) => f.severity).join() === "high,medium");
g.tables.security_findings = keep; g.settings = [];
g.tables.deep_scans = []; g.failFindings = true;
check("results not saved: says so, never 'finished'", Boolean((await ds.triggerDeepScan("mine")).error) && g.tables.deep_scans[0].status === "failed");

// --- GitHub: only the owner of the account may connect it
const { ownsInstallation, isGitHubAppConfigured } = load("../src/lib/github/app.ts");
Object.assign(process.env, { GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "x", GITHUB_APP_SLUG: "s" });
delete process.env.GITHUB_APP_CLIENT_ID; delete process.env.GITHUB_APP_CLIENT_SECRET;
check("GitHub stays off without the ownership check", !isGitHubAppConfigured());
Object.assign(process.env, { GITHUB_APP_CLIENT_ID: "c", GITHUB_APP_CLIENT_SECRET: "s" });
check("...and on with it", isGitHubAppConfigured());
let calls = 0;
const github = (o) => { calls = 0; globalThis.fetch = async (url) => {
  calls++;
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
  if (o.offline) throw new TypeError("offline");
  if (String(url).includes("login/oauth")) return json(o.token === null ? { error: "bad_verification_code" } : { access_token: "u" });
  if (String(url).includes("/user/installations/77/")) return o.sees === null ? json({ message: "Not Found" }, 404) : json({ total_count: o.sees });
  return json({ total_count: 4 });
}; };
const owns = (o, code = "code") => (github(o), ownsInstallation(code, 77, "inst"));
check("the owner", (await owns({ sees: 4 })) === true);
check("a stranger", (await owns({ sees: null })) === false);
check("someone who sees only some projects", (await owns({ sees: 2 })) === false);
check("a used or made-up code", (await owns({ token: null, sees: 4 })) === false);
check("no code: GitHub isn't even asked", (await owns({ sees: 4 }, null)) === false && calls === 0);
check("GitHub unreachable: no", (await owns({ offline: true })) === false);

// --- Error address: junk is refused, not a crash
const { NextRequest } = load("next/server");
const ingest = load("../src/app/api/ingest/error/route.ts");
for (const [body, want] of [["null", 400], ["7", 400], ["", 400], ["[]", 422], ["{}", 422]])
  check(`junk error report ${JSON.stringify(body)}`, (await ingest.POST(new NextRequest("https://pulse.test/api/ingest/error", { method: "POST", body }))).status === want);

// --- Search and the name at the top of the page
const { matches, crumbLabel } = load("../src/lib/search.ts");
check("search", matches("blood", "Blood Donation", "https://b.app") && matches(" DONATION  blood ", "Blood Donation") && matches("b.app", "Blood", "https://b.app") && matches("", "x") && !matches("zebra", "Blood Donation"));
const id = "ed6eb60d-2ceb-49db-9b33-84f6713eef70";
check("a name, never a long ID", crumbLabel(id, [{ id, name: "Shop", url: "" }]) === "Shop" && crumbLabel(id, null) === "Details" && crumbLabel("dashboard", null) === "Home" && crumbLabel("reports", null) === "Reports");

// --- The database script
const sql = fs.readFileSync(path.join(root, "supabase/migrations/31_only_your_own_apps.sql"), "utf8");
check("script locks the ownership tables", ["domain_verifications", "deep_scans", "github_installations"].every((t) => new RegExp(`revoke insert, update.* on public\\.${t} from anon, authenticated`).test(sql)));
const writers = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? writers(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const bad = writers(src).filter((f) => /supabase\s*\.from\("(domain_verifications|deep_scans)"\)\s*\.(insert|update|upsert)/.test(fs.readFileSync(f, "utf8")) && !fs.readFileSync(f, "utf8").includes("const supabase = createAdminClient()"));
check("no code still writes them as the user", !bad.length, bad);

// --- Buttons that can be pressed nonstop have a limit (real limiter, in-memory counter)
{
  const seen = { visits: 0, dates: 0 };
  g.seen = seen;
  const load2 = jitiPkg(import.meta.filename, { cache: false, alias: {
    ...alias,
    "@/lib/monitoring/engine": fake("engine", "exports.safeFetchWithSsrfProtection = async () => { globalThis.__t.seen.visits++; return { ok: true, status: 'online', responseTimeMs: 5, errorMessage: null }; }; exports.recordCheckAndEvaluateHealth = async () => {};"),
    "@/lib/monitoring/maintenance": fake("maint", "exports.getActiveMaintenance = async () => new Set();"),
    "@/lib/expiry/auto": fake("auto", "exports.refreshAppExpiries = async () => { globalThis.__t.seen.dates++; }; exports.remindIfClose = async () => {};"),
  } });
  const times = async (n, f) => { const out = []; for (let i = 0; i < n; i++) out.push(await f()); return out; };
  reset();
  const { probeApplicationNow } = load2("../src/app/actions/monitoring.ts");
  const probes = await times(12, () => probeApplicationNow("mine"));
  check("Check now works 10 times, then waits", probes.slice(0, 10).every((r) => r.success) && probes.slice(10).every((r) => !r.success && /Wait 10 minutes/.test(r.error)) && seen.visits === 10, [probes[0], probes[11], seen]);
  check("someone else's app still says not found", (await probeApplicationNow("theirs")).error === "Application not found");

  const { scanApplicationExpiries } = load2("../src/app/actions/expiry.ts");
  const scans = await times(12, () => scanApplicationExpiries());
  check("dates check works 10 times, then waits", scans.slice(0, 10).every((r) => !r.error) && scans.slice(10).every((r) => r.limited && /Wait 10 minutes/.test(r.error)) && seen.dates === 10, [scans[0], scans[11], seen]);

  process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "test-anon-key-for-local-tests-only";
  const { createBounty } = load2("../src/app/actions/bounties.ts");
  const bounty = () => createBounty({ title: "Fix my broken checkout", description: "The checkout page shows an error when people try to pay.", rewardAmount: 500, currency: "INR", deadlineDays: 7 });
  const running = (n, status) => Array.from({ length: n }, (_, i) => ({ id: `b${i}`, owner_id: "me", status }));
  g.tables.bounties = running(20, "open");
  const full = await bounty();
  check("20 running bounties is the most", !full.success && /20 bounties running/.test(full.error) && g.tables.bounties.length === 20, full);
  g.tables.bounties = running(30, "completed");
  const posts = await times(6, bounty);
  check("5 bounties an hour, finished ones don't count", posts.slice(0, 5).every((r) => r.success) && !posts[5].success && /in an hour/.test(posts[5].error) && g.tables.bounties.length === 35, [posts[0], posts[5]]);
}

fs.rmSync(fakes, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
