/**
 * The only way Pulse opens an address that somebody else typed in. Server-only.
 *
 * Checking an address first and opening it later isn't enough: the name can point somewhere else a
 * moment later, or the page can send us on. So the check also happens here, on the exact address of
 * every connection, and redirects are never followed on their own.
 */
import dns from "node:dns";
import type { LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { isPrivateOrBlockedIp, validateApplicationUrl } from "./url-validator";

/** DNS lookup that refuses private addresses. Also for connections that aren't web pages (certificates). */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) return callback(err, "", 0);
    const blocked = !found.length || found.some((a) => isPrivateOrBlockedIp(a.address));
    if (blocked) return callback(Object.assign(new Error("This address isn't public."), { code: "EBLOCKED" }), "", 0);
    if (options.all) (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, found);
    else callback(null, found[0].address, found[0].family);
  });
};

const agent = new Agent({ connect: { lookup: publicLookup, timeout: 10_000 }, headersTimeout: 30_000, bodyTimeout: 30_000 });

/** Tests replace this, so nothing leaves the computer. */
export const transport: { fetch: (url: string, init: RequestInit) => Promise<Response> } = {
  fetch: (url, init) =>
    undiciFetch(url, { ...(init as object), dispatcher: agent }) as unknown as Promise<Response>,
};

/** One request to a public address. Redirects come back as they are: check the next address, then call again. */
export function publicFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const { cache: _cache, ...rest } = init;
  return transport.fetch(url, { ...rest, redirect: "manual" });
}

/** Opens a public address and follows its redirects, checking every new address first. */
export async function safeFetch(initialUrl: string, init?: RequestInit, maxRedirects = 5): Promise<Response> {
  let url = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await validateApplicationUrl(url);
    if (!target.valid || !target.normalizedUrl) throw new Error(`Blocked: ${target.error}`);
    const res = await publicFetch(target.normalizedUrl, init);
    const next = [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get("location") : null;
    if (!next) return res;
    res.body?.cancel().catch(() => {});
    url = new URL(next, target.normalizedUrl).toString();
  }
  throw new Error("Too many redirects");
}

/**
 * The hosting (Vercel, Cloudflare) answered with a "prove you're human" page instead of the site.
 * People get through it, so the site isn't down, and what the page looks like says nothing about the site.
 */
export function isHumanCheck(headers: Headers | Record<string, string>): boolean {
  const get = (name: string) => (headers instanceof Object && "get" in headers && typeof headers.get === "function" ? headers.get(name) : (headers as Record<string, string>)[name]) ?? "";
  return /challenge/i.test(get("x-vercel-mitigated")) || /challenge/i.test(get("cf-mitigated"));
}

/** Reads at most `maxBytes` of an answer, for at most `maxMs`, so a huge or endless page can't fill the memory. */
export async function readText(res: Response, maxBytes: number, maxMs = 8000): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), maxMs); });
  try {
    while (size < maxBytes) {
      const chunk = await Promise.race([reader.read(), late]);
      if (!chunk || chunk.done) break;
      const part = chunk.value.subarray(0, maxBytes - size);
      size += part.byteLength;
      text += decoder.decode(part, { stream: true });
    }
  } catch {
    // Keep what arrived
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
  return text;
}
