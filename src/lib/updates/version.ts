import crypto from "node:crypto";

/** A build tool's fingerprint in a file name: "index-B3xk29Qa.js", "main.4f2a91bc.css", "_next/static/chunks/12-ab34cd56.js" */
const HASHED = /(?:^|[-._/])(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{8,}(?:\.[a-z]+)*$/;

/**
 * A short code for the version of a site, made from the names of its own script and style files.
 * Build tools give those files a new name on every update. Null when the site doesn't work that way:
 * then Pulse can't tell updates apart, and says so instead of guessing.
 */
export function siteVersion(html: string, pageUrl: string): string | null {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return null;
  }
  const files = new Set<string>();
  let hashed = false;
  for (const [, raw] of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
    let url: URL;
    try {
      url = new URL(raw.replace(/&amp;/g, "&"), page);
    } catch {
      continue;
    }
    const own = url.host === page.host || url.pathname.includes("/_next/static/");
    if (!own || !/\.(?:m?js|css)$/i.test(url.pathname) || url.pathname.startsWith("/cdn-cgi/")) continue;
    // Vercel adds the update's own id as ?dpl=
    const dpl = url.searchParams.get("dpl");
    files.add(url.pathname + (dpl ? `?dpl=${dpl}` : ""));
    if (dpl || HASHED.test(url.pathname.replace(/\.(?:m?js|css)$/i, ""))) hashed = true;
  }
  if (!hashed) return null;
  return crypto.createHash("sha256").update([...files].sort().join("\n")).digest("hex").slice(0, 32);
}
