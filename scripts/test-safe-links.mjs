// Sign-in links never leave Pulse, and nobody can list status pages. Run: node scripts/test-safe-links.mjs
import path from "node:path";
import fs from "node:fs";
import jitiPkg from "jiti";
const root = path.resolve(import.meta.dirname, "..");
const load = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const { safePath } = load("../src/lib/safe-path.ts");
let passed = 0, failed = 0;
const check = (name, ok, extra) => { if (ok) return passed++; failed++; console.log("FAIL", name, extra ?? ""); };

for (const good of ["/dashboard", "/reset-password", "/dashboard/settings?tab=github", "/dashboard/applications/a1?tab=alerts#top", "/dashboard?from=https://a.example"])
  check(`keeps ${good}`, safePath(good) === good, safePath(good));
for (const bad of [null, undefined, "", "dashboard", ".evil.com", "@evil.com", ":80@evil.com", "https://evil.com", "//evil.com", "///evil.com", "/\\evil.com", "\\\\evil.com", "/\t/evil.com", "/\n/evil.com", "/.//evil.com", "/x/..//evil.com", "javascript:alert(1)", " //evil.com", "%2F%2Fevil.com"])
  check(`refuses ${JSON.stringify(bad)}`, safePath(bad) === "/dashboard", safePath(bad));
check("own fallback", safePath("//evil.com", "/x") === "/x");
// Whatever comes out must stay on Pulse, both glued to the address and opened by the browser
for (const s of ["/a", "/\\x", "/.//x.com", "@x.com", "/%5cx.com", "/%09/x.com", "/..;//x.com"])
  for (const url of ["https://pulse.test" + safePath(s), new URL(safePath(s), "https://pulse.test").href]) check(`stays: ${s}`, new URL(url).host === "pulse.test", url);

const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
for (const [file, param] of [["src/app/auth/callback/route.ts", "next"], ["src/app/login/page.tsx", "redirect"], ["src/app/api/github/connect/route.ts", "redirect"]])
  check(`${file} uses it`, read(file).includes(`safePath(searchParams.get("${param}")`));
const all = read("supabase/all_migrations.sql");
check("a new database ends up locked too", all.lastIndexOf('drop policy if exists "Public can view enabled status pages"') > all.lastIndexOf('CREATE POLICY "Public can view enabled status pages"'));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
