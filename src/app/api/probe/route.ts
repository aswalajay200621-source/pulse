import type { NextRequest } from "next/server";

/**
 * Opens a page from another part of the world than Pulse's main servers (Mumbai), for a second
 * opinion before Pulse says a site is down. Only Pulse itself can call it.
 */
export const runtime = "edge";
export const preferredRegion = ["iad1"]; // Washington, D.C.
export const dynamic = "force-dynamic";

const LIMIT_MS = 8000;

async function sameSecret(given: string, expected: string): Promise<boolean> {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([hash(given), hash(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Real public host names only. This runs outside any private network, so there is nothing internal to reach. */
function publicPage(value: string): URL | null {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const name = /^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]+$/.test(host) && !/\.(?:local|internal|localhost|test)$/.test(host);
    return (url.protocol === "https:" || url.protocol === "http:") && name && !url.port ? url : null;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !(await sameSecret(request.headers.get("authorization") ?? "", `Bearer ${secret}`))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  let url = publicPage(String(body?.url ?? ""));
  if (!url) return Response.json({ error: "Not a public address" }, { status: 400 });

  const region = process.env.VERCEL_REGION ?? null;
  const signal = AbortSignal.timeout(LIMIT_MS);
  try {
    for (let hop = 0; hop < 5 && url; hop++) {
      const res: Response = await fetch(url, {
        redirect: "manual",
        cache: "no-store",
        signal,
        headers: { "User-Agent": "PulseMonitor/1.0 (+https://pulse.monitor)", Accept: "text/html,application/json,*/*;q=0.8" },
      });
      await res.body?.cancel();
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!next) return Response.json({ up: res.status >= 200 && res.status < 300, region });
      url = publicPage(new URL(next, url).toString());
    }
    return Response.json({ up: false, region });
  } catch {
    return Response.json({ up: false, region });
  }
}
