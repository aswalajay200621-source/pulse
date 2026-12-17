/**
 * Pulse Node.js SDK v1.0.0 — server-side error reporting. Node 18+, no dependencies.
 * Download into your project (e.g. src/lib/pulse-node.mjs) and import it.
 *
 *   import * as Pulse from "./pulse-node.mjs";
 *   Pulse.init({ key: process.env.PULSE_INGEST_KEY, release: process.env.VERCEL_GIT_COMMIT_SHA });
 *   try { ... } catch (err) { await Pulse.captureException(err, { route: "/api/checkout" }); }
 *
 * Next.js 15 (src/instrumentation.ts):
 *   import * as Pulse from "./lib/pulse-node.mjs";
 *   export function register() { Pulse.init({ key: process.env.PULSE_INGEST_KEY, release: process.env.VERCEL_GIT_COMMIT_SHA, captureUnhandled: false }); }
 *   export const onRequestError = Pulse.onRequestError;
 */

const VERSION = "1.0.0";
let cfg = null;
const pending = new Set();
const crumbs = [];

/**
 * @param {{ key: string, release?: string, environment?: string, endpointOrigin?: string,
 *           captureUnhandled?: boolean, beforeSend?: (payload: object) => object | null }} options
 */
export function init(options = {}) {
  if (!options.key) {
    console.warn("[Pulse] init() needs a key (pk_...)");
    return;
  }
  const origin = (options.endpointOrigin || "https://pulse-woad-nine.vercel.app").replace(/\/$/, "");
  cfg = {
    key: options.key,
    release: options.release ? String(options.release).slice(0, 100) : undefined,
    environment: (options.environment || process.env.NODE_ENV || "").slice(0, 40) || undefined,
    endpoint: `${origin}/api/ingest/error`,
    beforeSend: options.beforeSend,
  };

  if (options.captureUnhandled !== false) {
    // Report, then exit with code 1 like Node does by default.
    process.on("uncaughtException", async (err) => {
      await captureException(err, { route: "process:uncaughtException" });
      await flush(2000);
      process.exit(1);
    });
    process.on("unhandledRejection", async (reason) => {
      const err = reason instanceof Error ? reason : new Error(`Unhandled promise rejection: ${safeString(reason)}`);
      await captureException(err, { route: "process:unhandledRejection" });
      await flush(2000);
      process.exit(1);
    });
  }
}

/** Add a breadcrumb (last 30 are sent with the next error from this process). */
export function addBreadcrumb(type, message, level = "info") {
  crumbs.push({ t: Date.now(), type: String(type).slice(0, 20), message: String(message).slice(0, 300), level });
  if (crumbs.length > 30) crumbs.shift();
}

/** Send an error to Pulse. Never throws. */
export async function captureException(error, { route } = {}) {
  if (!cfg) return;
  const err = error instanceof Error ? error : new Error(safeString(error));
  let payload = {
    name: String(err.name || "Error").slice(0, 200),
    message: String(err.message || "Unknown error").slice(0, 1000),
    stack: String(err.stack || `${err.name}: ${err.message}`).slice(0, 10000),
    route: route || "/server",
    release: cfg.release,
    environment: cfg.environment,
    userAgent: `node/${process.versions.node}`,
    breadcrumbs: crumbs.slice(),
    handled: true,
    sdk: `pulse-node/${VERSION}`,
  };
  if (typeof cfg.beforeSend === "function") {
    try { payload = cfg.beforeSend(payload); } catch { /* keep original */ }
    if (!payload) return;
  }

  const p = fetch(cfg.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-pulse-key": cfg.key },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  })
    .then(() => {})
    .catch(() => {});
  pending.add(p);
  p.finally(() => pending.delete(p));
  return p;
}

/** Wait for in-flight reports (e.g. before a serverless function returns). */
export async function flush(timeoutMs = 2000) {
  await Promise.race([
    Promise.allSettled([...pending]),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ]);
}

/** Next.js 15 `onRequestError` hook: `export const onRequestError = Pulse.onRequestError;` */
export async function onRequestError(error, request) {
  const path = request && typeof request.path === "string" ? request.path.split("?")[0] : undefined;
  await captureException(error, { route: path });
}

function safeString(v) {
  try {
    return typeof v === "object" ? JSON.stringify(v).slice(0, 500) : String(v);
  } catch {
    return String(v);
  }
}
