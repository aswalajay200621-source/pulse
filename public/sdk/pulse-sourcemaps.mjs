#!/usr/bin/env node
/**
 * Pulse source map uploader v1.0.0 — Node 18+, no dependencies.
 *
 * Uploads every *.js.map in --dir for a release, so Pulse can show original
 * file names and line numbers in browser stack traces.
 *
 *   PULSE_UPLOAD_KEY=pu_... node pulse-sourcemaps.mjs \
 *     --dir .next/static --url-prefix /_next/static --release $VERCEL_GIT_COMMIT_SHA --delete-after
 *
 * Options:
 *   --dir           Folder with the built .js and .js.map files (required)
 *   --url-prefix    URL path where that folder is served (default "/")
 *   --release       Must match the release sent by the SDK
 *                   (default: VERCEL_GIT_COMMIT_SHA, GITHUB_SHA or PULSE_RELEASE)
 *   --delete-after  Delete the .map files after upload so they are not publicly served
 *   --endpoint      Pulse URL (default https://pulse-woad-nine.vercel.app)
 * The upload key is read from PULSE_UPLOAD_KEY (or --key). Keep it secret.
 */
import fs from "node:fs/promises";
import path from "node:path";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const name = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[name] = true;
    else { out[name] = next; i++; }
  }
  return out;
}

async function* walk(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && entry.name.endsWith(".js.map")) yield full;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const key = args.key || process.env.PULSE_UPLOAD_KEY;
  const dir = args.dir;
  const prefix = "/" + String(args["url-prefix"] || "/").replace(/^\/+|\/+$/g, "");
  const release = args.release || process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || process.env.PULSE_RELEASE;
  const endpoint = String(args.endpoint || "https://pulse-woad-nine.vercel.app").replace(/\/$/, "");

  if (!key || !String(key).startsWith("pu_")) fail("Set PULSE_UPLOAD_KEY to a source map upload key (pu_...).");
  if (!dir) fail("--dir is required (e.g. .next/static or dist/assets).");
  if (!release) fail("--release is required (or set VERCEL_GIT_COMMIT_SHA / GITHUB_SHA / PULSE_RELEASE).");

  const files = [];
  for await (const f of walk(path.resolve(dir))) files.push(f);
  if (files.length === 0) {
    console.log(`[pulse] No .js.map files found in ${dir}. Enable source maps in your build (Next.js: productionBrowserSourceMaps: true).`);
    return;
  }

  console.log(`[pulse] Uploading ${files.length} source map(s) for release ${release}...`);
  let ok = 0, failed = 0;
  const queue = files.slice();
  async function worker() {
    while (queue.length) {
      const file = queue.shift();
      const rel = path.relative(path.resolve(dir), file).split(path.sep).join("/");
      const urlPath = (prefix === "/" ? "" : prefix) + "/" + rel.replace(/\.map$/, "");
      try {
        const body = await fs.readFile(file, "utf8");
        const res = await fetch(
          `${endpoint}/api/sourcemaps?release=${encodeURIComponent(release)}&path=${encodeURIComponent(urlPath)}`,
          { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body }
        );
        if (res.ok) {
          ok++;
          if (args["delete-after"]) await fs.unlink(file);
        } else {
          failed++;
          const msg = await res.text().catch(() => "");
          console.warn(`[pulse] ${urlPath}: HTTP ${res.status} ${msg.slice(0, 200)}`);
        }
      } catch (err) {
        failed++;
        console.warn(`[pulse] ${urlPath}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  console.log(`[pulse] Done: ${ok} uploaded, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

function fail(msg) {
  console.error(`[pulse] ${msg}`);
  process.exit(1);
}

main();
