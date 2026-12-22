// Everyday wording: status codes, saved messages, explanations. Run: node scripts/test-plain-words.mjs
import path from "node:path";
import jitiPkg from "jiti";

const root = path.resolve(import.meta.dirname, "..");
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const { blamesDatabase, explainBackendFailure, describeStatusCode, explainError, plainMessage, severityCounts, severityLabel } = load("../src/lib/plain-words.ts");
const { explainFinding } = load("../src/lib/explanations/engine.ts");
const { EXPLANATION_RULES } = load("../src/lib/explanations/rules.ts");

let passed = 0;
let failed = 0;
const is = (name, got, want) => {
  if (got === want) passed++;
  else { failed++; console.log("FAIL", name, "\n  got ", got, "\n  want", want); }
};

is("503", describeStatusCode(503), "The server is paused, overloaded or being updated (code 503)");
is("unknown 5xx", describeStatusCode(521), "Something went wrong on the server (code 521)");
is("unknown 4xx", describeStatusCode(418), "The site answered with an error (code 418)");
is("severity", severityLabel("critical"), "Urgent");
is("counts skip zeros", severityCounts({ critical: 2, high: 0, medium: 1, low: 0 }), "2 urgent, 1 moderate");
is("no counts", severityCounts({}), "");

// Messages saved before the rewording
is("old server error", plainMessage("Server error (503)"), describeStatusCode(503));
is("old 404", plainMessage("Page not found (404)"), "Page not found (code 404)");
is("old down alert", plainMessage("Pulse checked your app twice (30 seconds apart) and it failed both times: Server error (500)."), "Pulse checked twice in a row and it failed both times. Reason: Something broke on the server (code 500).");
is("old scan alert", plainMessage("0 critical, 2 high, 3 medium, 1 low severity findings."), "2 serious, 3 moderate, 1 minor. Open Security to see how to fix each one.");
is("old backend alert", plainMessage("My $1 App health check failing"), "My $1 App: backend or database not working");
is("old job alert", plainMessage('"Backup" is pinging again after 2 hours without a ping.'), '"Backup" is running again after 2 hours of silence.');
is("other text untouched", plainMessage("Shop is back online"), "Shop is back online");
for (const m of ["Server error (503)", "Page not found (404)", "New error group detected"]) is(`stable when run twice: ${m}`, plainMessage(plainMessage(m)), plainMessage(m));

is("code error explained", explainError("TypeError: Cannot read properties of undefined (reading 'id')"), "The app expected some information, but it was missing.");
is("unknown error", explainError("Oops"), null);

// Backend check: name the database when it's the cause
const down = "Your app's database is paused or down";
is("page names the database", explainBackendFailure(503, '{"status":"error","database":"unreachable"}'), down);
is("nested answer", explainBackendFailure(500, '{"database":{"status":"down"}}'), down);
is("plain text", explainBackendFailure(500, "Error: could not connect to database"), down);
is("503, no reason given", explainBackendFailure(503, null), "Your app's database is probably paused or down");
is("database fine", explainBackendFailure(503, '{"status":"error","database":"ok","mail":"down"}'), "Your database works, but another part of your backend is failing");
is("hosting's own page", explainBackendFailure(503, "<!DOCTYPE html><title>Service unavailable</title>"), "Your backend is switched off or overloaded");
is("web page instead of an answer", explainBackendFailure(200, "<!doctype html>").startsWith("Pulse couldn't find"), true);
is("no answer at all", explainBackendFailure(null, null), null);
is("unrelated error", blamesDatabase("Something went wrong"), false);

// Every explanation: no unexplained jargon in the parts everyone reads
const jargon = /\b(HTTP|TLS|HSTS|CSP|XSS|CORS|RDAP|MIME|SSRF|endpoint|header|payload|dependenc\w+|credential\w*|environment variable|query parameter|vulnerabilit\w+)\b/;
for (const r of EXPLANATION_RULES)
  for (const k of ["title", "plainExplanation", "whyItMatters", "possibleConsequences", "plainFix"])
    is(`${r.ruleId}.${k}`, r[k] ? (r[k].match(jargon)?.[0] ?? "clean") : "missing", "clean");

const csp = explainFinding({ ruleId: "missing-csp", title: "Missing Content-Security-Policy Header", remediation: "Define a CSP header" });
is("plain title", csp.plainTitle, "No list of scripts allowed to run on your site");
is("developer keeps the original title", csp.title, "Missing Content-Security-Policy Header");
is("developer keeps the exact fix", csp.developerFix, "Define a CSP header");
is("found by title only", explainFinding({ category: "security_header", title: "Missing X-Frame-Options Header" }).plainTitle, "Other sites can show your site inside theirs");
is("category guess keeps its own title", explainFinding({ category: "secret_exposure", title: "Slack token in config" }).plainTitle, "Slack token in config");
const pkg = explainFinding({ source: "dependency_scan", category: "vulnerable_dependency", packageName: "lodash", fixedVersion: "4.17.21", title: "lodash@4.0.0 — GHSA-x" });
is("package named", pkg.plainTitle, "lodash has a known security problem");
is("package fix", pkg.howToFix, "Update lodash to version 4.17.21 or newer, then release your app again.");

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
