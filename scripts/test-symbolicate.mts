// Local test for stack symbolication + scrubbing. Run: node scripts/test-symbolicate.mts
import assert from "node:assert/strict";
import { SourceMapGenerator, SourceMapConsumer } from "source-map-js";
import { symbolicateWith, parseFrame, cleanSourcePath, stackUrlPaths } from "../src/lib/errors/symbolicate-core.ts";
import { scrubStack } from "../src/lib/errors/scrubber.ts";

const original = [
  "export function checkout(user) {",
  "  const name = user?.profile.name;",
  "  throw new Error(\"boom \" + name);",
  "}",
].join("\n");

// Minified: function a(b){const c=b?.profile.name;throw new Error("boom "+c)}
const gen = new SourceMapGenerator({ file: "app-abc.js" });
const src = "webpack://_N_E/./src/app/checkout.ts";
gen.setSourceContent(src, original);
gen.addMapping({ generated: { line: 1, column: 0 }, original: { line: 1, column: 0 }, source: src, name: "checkout" });
gen.addMapping({ generated: { line: 1, column: 14 }, original: { line: 2, column: 2 }, source: src });
gen.addMapping({ generated: { line: 1, column: 38 }, original: { line: 3, column: 2 }, source: src });
const consumer = new SourceMapConsumer(JSON.parse(gen.toString()));

const stack = [
  "Error: boom jane@example.com",
  "    at a (https://shop.example.com/_next/static/chunks/app-abc.js?v=1:1:39)",
  "    at https://shop.example.com/_next/static/chunks/other.js:5:5",
].join("\n");

// Parsing
assert.deepEqual(parseFrame("    at a (https://x.com/a.js:1:39)"), { fn: "a", url: "https://x.com/a.js", line: 1, column: 39 });
assert.deepEqual(parseFrame("a@https://x.com/a.js:1:39"), { fn: "a", url: "https://x.com/a.js", line: 1, column: 39 });
assert.equal(cleanSourcePath("webpack://_N_E/./src/app/page.tsx"), "src/app/page.tsx");
assert.equal(cleanSourcePath("../../src/main.ts"), "src/main.ts");
assert.deepEqual(stackUrlPaths(stack), ["/_next/static/chunks/app-abc.js", "/_next/static/chunks/other.js"]);

// Symbolication
const res = symbolicateWith(stack, (p) => (p === "/_next/static/chunks/app-abc.js" ? consumer : null));
console.log(res.stack + "\n");
assert.equal(res.resolvedFrames, 1);
assert.match(res.stack, /at <anonymous> \(src\/app\/checkout\.ts:3:3\)/);
assert.match(res.stack, /> throw new Error\("boom " \+ name\);/);
assert.match(res.stack, /other\.js:5:5/); // unmapped frame kept as-is

// Firefox frame format
const ff = symbolicateWith("checkout@https://shop.example.com/_next/static/chunks/app-abc.js:1:39", () => consumer);
assert.match(ff.stack, /at checkout \(src\/app\/checkout\.ts:3:3\)/);

// Scrubbing keeps code like `user?.profile` but still redacts secrets in code lines
const scrubbed = scrubStack(
  [
    "Error: boom jane@example.com",
    "    at a (https://shop.example.com/app.js?token=abc:1:39)",
    "      > const name = user?.profile.name;",
    "      > const key = \"ghp_abcdefghijklmnopqrstuvwxyz0123456789\";",
  ].join("\n"),
  40
);
console.log(scrubbed + "\n");
assert.match(scrubbed, /Error: boom \[REDACTED\]/);
assert.doesNotMatch(scrubbed, /token=abc/);
assert.match(scrubbed, /user\?\.profile\.name/);
assert.match(scrubbed, /const key = "\[REDACTED\]"/);

console.log("All symbolication tests passed.");

// Breadcrumb selectors keep "#id"; secrets still redacted
import { scrubSecrets } from "../src/lib/errors/scrubber.ts";
assert.equal(scrubSecrets('button#pay "Pay now"'), 'button#pay "Pay now"');
assert.equal(scrubSecrets("user jane@example.com clicked"), "user [REDACTED] clicked");
console.log("Breadcrumb scrub tests passed.");
