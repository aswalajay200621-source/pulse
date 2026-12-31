import dns from "node:dns/promises";
import net from "node:net";

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  resolvedIp?: string;
  error?: string;
}

/**
 * Checks if an IPv4 address is in a private, loopback, or reserved range.
 */
function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) {
    return true; // invalid = treat as blocked
  }

  const [a, b, c, d] = parts;

  // 0.0.0.0/8 (Current network)
  if (a === 0) return true;

  // 10.0.0.0/8 (Private)
  if (a === 10) return true;

  // 100.64.0.0/10 (Shared address / CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;

  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;

  // 169.254.0.0/16 (Link-local / Cloud metadata e.g. 169.254.169.254)
  if (a === 169 && b === 254) return true;

  // 172.16.0.0/12 (Private)
  if (a === 172 && b >= 16 && b <= 31) return true;

  // 192.0.0.0/24 (IETF Protocol Assignments)
  if (a === 192 && b === 0 && c === 0) return true;

  // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && c === 2) return true;

  // 192.88.99.0/24 (6to4 Relay Anycast)
  if (a === 192 && b === 88 && c === 99) return true;

  // 192.168.0.0/16 (Private)
  if (a === 192 && b === 168) return true;

  // 198.18.0.0/15 (Network benchmark tests)
  if (a === 198 && b >= 18 && b <= 19) return true;

  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && b === 51 && c === 100) return true;

  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;

  // 224.0.0.0/4 (Multicast)
  if (a >= 224 && a <= 239) return true;

  // 240.0.0.0/4 (Reserved / Future use)
  if (a >= 240) return true;

  // Broadcast
  if (a === 255 && b === 255 && c === 255 && d === 255) return true;

  return false;
}

/**
 * Checks if an IPv6 address is in a private, loopback, or reserved range.
 */
function isPrivateOrReservedIPv6(ip: string): boolean {
  const g = ipv6Groups(ip);
  if (!g) return true; // unreadable = treat as blocked
  const ipv4 = (hi: number, lo: number) => isPrivateOrReservedIPv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);

  // An IPv4 address written as IPv6 (::ffff:a.b.c.d) is judged as that IPv4 address
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return ipv4(g[6], g[7]);
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) also carry an IPv4 address inside
  if (g[0] === 0x64 && g[1] === 0xff9b) return g.slice(2, 6).some((x) => x !== 0) || ipv4(g[6], g[7]);
  if (g[0] === 0x2002) return ipv4(g[1], g[2]);
  // Teredo and documentation addresses
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true;

  // Public addresses all start with 2 or 3. The rest is local, private, multicast or reserved.
  return (g[0] & 0xe000) !== 0x2000;
}

/** The eight numbers of an IPv6 address, however it is written. */
function ipv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase().split("%")[0];
  const v4 = text.match(/^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c, d] = v4.slice(2).map(Number);
    text = `${v4[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const read = (part: string | undefined) => (part ? part.split(":").map((x) => parseInt(x, 16)) : []);
  const start = read(head);
  const end = read(tail);
  const groups = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill(0), ...end];
  return groups.length === 8 && groups.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? groups : null;
}

/**
 * Checks if an IP is private, loopback, link-local, or cloud metadata.
 */
export function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    return isPrivateOrReservedIPv4(ip);
  }
  if (net.isIPv6(ip)) {
    return isPrivateOrReservedIPv6(ip);
  }
  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "0.0.0.0",
  "metadata.google.internal",
  "instance-data",
  "metadata",
]);

/**
 * Validates that an application URL is safe to monitor and not targeting internal networks or cloud metadata.
 */
export async function validateApplicationUrl(rawUrl: string): Promise<UrlValidationResult> {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { valid: false, error: "Application URL is required." };
  }

  const trimmed = rawUrl.trim();
  let parsed: URL;

  try {
    const withProtocol = trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? trimmed
      : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    return { valid: false, error: "Invalid URL structure." };
  }

  // 1. Protocol validation (HTTP and HTTPS only)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { valid: false, error: "The address must start with http:// or https://." };
  }
  if (trimmed.length > 2000) {
    return { valid: false, error: "This address is too long." };
  }

  // 2. Hostname string checks
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

  if (!hostname || hostname.length > 253) {
    return { valid: false, error: "Invalid hostname." };
  }

  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return { valid: false, error: "Internal or localhost addresses cannot be monitored." };
  }

  // Block internal domain suffixes
  const blockedSuffixes = [".local", ".internal", ".localhost", ".lan", ".home", ".corp"];
  for (const suffix of blockedSuffixes) {
    if (hostname.endsWith(suffix)) {
      return { valid: false, error: `Internal domain (${suffix}) cannot be monitored.` };
    }
  }

  // Check if hostname is directly an IP literal
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      return { valid: false, error: "Private or loopback IP addresses cannot be monitored." };
    }
    return {
      valid: true,
      normalizedUrl: parsed.origin + parsed.pathname + parsed.search,
      resolvedIp: hostname,
    };
  }

  // 3. DNS Resolution check (prevent DNS rebinding & SSRF)
  try {
    const lookupResult = await dns.lookup(hostname, { all: true });

    if (!lookupResult || lookupResult.length === 0) {
      return { valid: false, error: `We couldn't find ${hostname}. Check the spelling.` };
    }

    for (const record of lookupResult) {
      if (isPrivateOrBlockedIp(record.address)) {
        return {
          valid: false,
          error: `${hostname} points to a private address, so Pulse can't check it.`,
        };
      }
    }

    const primaryIp = lookupResult[0].address;

    return {
      valid: true,
      normalizedUrl: parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname) + parsed.search,
      resolvedIp: primaryIp,
    };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "ENOTFOUND") {
      return { valid: false, error: `We couldn't find ${hostname}. Check the spelling.` };
    }
    return { valid: false, error: `We couldn't find this address. Check the spelling and try again.` };
  }
}
