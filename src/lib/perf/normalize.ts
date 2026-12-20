/**
 * Pure helpers for performance data: clean up routes/endpoints so similar URLs
 * group together (/users/42 and /users/7 → /users/:id) and nothing private is kept.
 */
import { scrubString } from "@/lib/errors/scrubber";

const ID_SEGMENT = [
  /^\d+$/, // 42
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // uuid
  /^[0-9a-f]{16,}$/i, // long hex (mongo ids, hashes)
  /^[A-Za-z0-9_-]{20,}$/, // long opaque tokens / slugs
  /^[^@\s]+@[^@\s]+$/, // emails
];

function normalizeSegment(seg: string): string {
  let s = seg;
  try {
    s = decodeURIComponent(seg);
  } catch {
    /* keep as is */
  }
  if (ID_SEGMENT.some((re) => re.test(s))) return ":id";
  // Segments that mix digits into words, like "order-12345" → "order-:id"
  if (/\d{4,}/.test(s)) return s.replace(/\d{4,}/g, ":id").slice(0, 60);
  return s.slice(0, 60);
}

/** "/users/42/orders?x=1#y" → "/users/:id/orders". Max 10 segments. */
export function normalizePath(path: string): string {
  const p = String(path || "/").replace(/[?#].*$/, "");
  const segs = p.split("/").filter(Boolean).slice(0, 10).map(normalizeSegment);
  const out = "/" + segs.join("/");
  return scrubString(out).slice(0, 200) || "/";
}

/**
 * Endpoint for an API call. Same-origin calls keep only the path;
 * other hosts keep "host/path" (no scheme, port, user info, query).
 */
export function normalizeEndpoint(url: string, pageOrigin?: string): string | null {
  const raw = String(url || "").trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw, pageOrigin || "https://same.origin");
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const path = normalizePath(u.pathname);
  const same = !pageOrigin ? u.host === "same.origin" : u.origin === pageOrigin || u.host === "same.origin";
  if (same) return path;
  const host = u.hostname.toLowerCase().slice(0, 100);
  return (host + path).slice(0, 250);
}

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
export function normalizeMethod(m: unknown): string {
  const s = String(m || "GET").toUpperCase();
  return METHODS.has(s) ? s : "OTHER";
}

/** Whole milliseconds within 0..600000, else null. */
export function cleanMs(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 600000) return null;
  return Math.round(n);
}

export function cleanCls(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 1000) / 1000;
}

/** Google's Web Vitals thresholds: [good up to, needs improvement up to]. */
export const THRESHOLDS = {
  lcp: [2500, 4000],
  inp: [200, 500],
  cls: [0.1, 0.25],
  fcp: [1800, 3000],
  ttfb: [800, 1800],
  load: [3000, 6000],
  api: [500, 1500],
} as const;

export type Rating = "good" | "needs-improvement" | "poor";

export function rate(metric: keyof typeof THRESHOLDS, value: number | null | undefined): Rating | null {
  if (value == null || !Number.isFinite(value)) return null;
  const [good, ni] = THRESHOLDS[metric];
  return value <= good ? "good" : value <= ni ? "needs-improvement" : "poor";
}
