// Links in sign-up and password emails. Run: node scripts/test-email-links.mjs
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import jitiPkg from "jiti";
const root = path.resolve(import.meta.dirname, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pulse-links-"));
const fake = path.join(dir, "server.js");
fs.writeFileSync(fake, "exports.createClient = async () => ({ auth: { verifyOtp: async (v) => { globalThis.calls.push(v); return { error: v.token_hash === 'good' ? null : new Error('expired') }; } } });");
const load = jitiPkg(import.meta.filename, { alias: { "@/lib/supabase/server": fake, "@": path.join(root, "src") }, cache: false });
const { GET, HEAD } = load("../src/app/auth/confirm/route.ts");
const { signInError } = load("../src/lib/sign-in-errors.ts");
let passed = 0, failed = 0;
const check = (name, ok, extra) => (ok ? passed++ : (failed++, console.log("FAIL", name, extra ?? "")));
globalThis.calls = [];
const go = async (q) => (await GET(new Request("https://pulse.test/auth/confirm?" + q))).headers.get("location").replace("https://pulse.test", "");

for (const [q, to] of [
  ["token_hash=good&type=email", "/dashboard"],
  ["token_hash=good&type=recovery", "/reset-password"],
  ["token_hash=old&type=email", "/login?error=confirm-link"],
  ["token_hash=old&type=recovery", "/login?error=reset-link"],
  ["token_hash=good&type=email&next=//evil.com", "/dashboard"],
]) check(q, (await go(q)) === to, await go(q));
globalThis.calls = [];
for (const q of ["", "type=email", "token_hash=good", "token_hash=good&type=invite", "token_hash=good&type=constructor"]) check(`refuses "${q}"`, (await go(q)) === "/login?error=failed");
check("refused links never reach the database", globalThis.calls.length === 0);
check("a mail program's look doesn't use the link up", HEAD().status === 200 && globalThis.calls.length === 0);
check("no message without a code", signInError(null) === null);
check("strangers can't write on the sign-in page", !signInError("Call 555 now").includes("555") && typeof signInError("constructor") === "string");
for (const c of ["confirm-link", "reset-link", "github"]) check(`message for ${c}`, signInError(c) !== signInError("failed"));
fs.rmSync(dir, { recursive: true });
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
