// Run: node scripts/test-perf-normalize.mjs
import jitiPkg from "jiti";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const jiti = jitiPkg(import.meta.filename, { alias: { "@": path.join(root, "src") } });
const n = jiti("../src/lib/perf/normalize.ts");

let fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`}`);
};

eq("numeric id", n.normalizePath("/users/42/orders"), "/users/:id/orders");
eq("uuid", n.normalizePath("/b/50debda5-c8fc-442a-ac73-0a9eada5b5e3"), "/b/:id");
eq("query+hash stripped", n.normalizePath("/search?q=secret#top"), "/search");
eq("email segment", n.normalizePath("/u/jane@example.com/profile"), "/u/:id/profile");
eq("encoded email", n.normalizePath("/u/jane%40example.com"), "/u/:id");
eq("long token", n.normalizePath("/reset/abcDEF123456ghiJKL7890xyz"), "/reset/:id");
eq("mixed digits", n.normalizePath("/order-123456"), "/order-:id");
eq("root", n.normalizePath("/"), "/");
eq("empty", n.normalizePath(""), "/");
eq("normal words kept", n.normalizePath("/dashboard/settings"), "/dashboard/settings");
eq("same-origin endpoint", n.normalizeEndpoint("https://shop.com/api/items/9?x=1", "https://shop.com"), "/api/items/:id");
eq("relative endpoint", n.normalizeEndpoint("/api/cart", "https://shop.com"), "/api/cart");
eq("cross-origin endpoint", n.normalizeEndpoint("https://API.stripe.com:443/v1/charges/123", "https://shop.com"), "api.stripe.com/v1/charges/:id");
eq("userinfo dropped", n.normalizeEndpoint("https://user:pw@x.com/a", "https://shop.com"), "x.com/a");
eq("bad scheme", n.normalizeEndpoint("javascript:alert(1)", "https://shop.com"), null);
eq("empty endpoint", n.normalizeEndpoint("", "https://shop.com"), null);
eq("method ok", n.normalizeMethod("post"), "POST");
eq("method weird", n.normalizeMethod("HACK"), "OTHER");
eq("ms round", n.cleanMs(123.6), 124);
eq("ms negative", n.cleanMs(-1), null);
eq("ms huge", n.cleanMs(9e9), null);
eq("ms string junk", n.cleanMs("abc"), null);
eq("cls", n.cleanCls(0.12345), 0.123);
eq("cls bad", n.cleanCls(Infinity), null);
eq("rate good", n.rate("lcp", 2000), "good");
eq("rate ni", n.rate("lcp", 3000), "needs-improvement");
eq("rate poor", n.rate("cls", 0.3), "poor");
eq("rate null", n.rate("inp", null), null);

console.log(fail ? `\n${fail} FAILED` : "\nALL PASSED");
process.exit(fail ? 1 : 0);
