import tls from "node:tls";
import { validateApplicationUrl } from "@/lib/security/url-validator";
import { publicLookup } from "@/lib/security/safe-http";
import type { ExpiryStatus } from "@/lib/supabase/types";
import { registrableDomain } from "./registrable-domain";

export interface ExpiryInspectionResult {
  status: ExpiryStatus;
  expiryDate: string | null;
  daysRemaining: number | null;
  issuer: string | null;
  errorMessage: string | null;
  /** There is no date to find here, so an older saved one is wrong. */
  permanent?: boolean;
  /** A certificate made for about 90 days: these are normally renewed automatically. */
  shortLived?: boolean;
}

export function computeExpiryStatus(
  expiryDateIso: string | null,
  nowMs: number = Date.now()
): { status: ExpiryStatus; daysRemaining: number | null } {
  if (!expiryDateIso) {
    return { status: "unknown", daysRemaining: null };
  }
  const expiryMs = new Date(expiryDateIso).getTime();
  if (Number.isNaN(expiryMs)) {
    return { status: "unknown", daysRemaining: null };
  }
  const daysRemaining = Math.ceil((expiryMs - nowMs) / (1000 * 60 * 60 * 24));
  if (daysRemaining <= 0) {
    return { status: "expired", daysRemaining };
  }
  if (daysRemaining <= 30) {
    return { status: "expiring_soon", daysRemaining };
  }
  return { status: "healthy", daysRemaining };
}

/**
 * Inspects the TLS certificate of an HTTPS host with SSRF protection.
 * Never invents dates; records inspection errors if DNS/TLS fails.
 */
export async function inspectTlsCertificate(rawUrl: string): Promise<ExpiryInspectionResult> {
  const validation = await validateApplicationUrl(rawUrl);
  if (!validation.valid || !validation.normalizedUrl) {
    return {
      status: "error",
      expiryDate: null,
      daysRemaining: null,
      issuer: null,
      errorMessage: validation.error || "Pulse can't check this address because it isn't public.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(validation.normalizedUrl);
  } catch {
    return {
      status: "error",
      expiryDate: null,
      daysRemaining: null,
      issuer: null,
      errorMessage: "Invalid URL.",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      status: "unknown",
      expiryDate: null,
      daysRemaining: null,
      issuer: null,
      errorMessage: "Your site doesn't use a secure (https) address, so it has no certificate.",
      permanent: true,
    };
  }

  const host = parsed.hostname;
  const port = parsed.port ? Number(parsed.port) : 443;

  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
        lookup: publicLookup,
        rejectUnauthorized: false,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();

          if (!cert || !cert.valid_to) {
            resolve({
              status: "error",
              expiryDate: null,
              daysRemaining: null,
              issuer: null,
              errorMessage: "Your server didn't show a security certificate.",
            });
            return;
          }

          const expiryDate = new Date(cert.valid_to).toISOString();
          const { status, daysRemaining } = computeExpiryStatus(expiryDate);
          const lifetimeDays = (new Date(cert.valid_to).getTime() - new Date(cert.valid_from).getTime()) / 86_400_000;
          const rawIssuer =
            cert.issuer?.O || cert.issuer?.CN || (typeof cert.issuer === "string" ? cert.issuer : null);
          const issuer = Array.isArray(rawIssuer) ? (rawIssuer[0] ?? null) : rawIssuer;

          if (!socket.authorized && status === "healthy") {
            resolve({
              status: "error",
              expiryDate,
              daysRemaining,
              issuer,
              errorMessage: `Certificate untrusted: ${socket.authorizationError || "Invalid chain"}`,
            });
            return;
          }

          resolve({
            status,
            expiryDate,
            daysRemaining,
            issuer,
            errorMessage: null,
            shortLived: lifetimeDays <= 100,
          });
        } catch (err: unknown) {
          socket.destroy();
          resolve({
            status: "error",
            expiryDate: null,
            daysRemaining: null,
            issuer: null,
            errorMessage: err instanceof Error ? err.message : "We couldn't read the security certificate.",
          });
        }
      }
    );

    socket.setTimeout(8000, () => {
      socket.destroy();
      resolve({
        status: "error",
        expiryDate: null,
        daysRemaining: null,
        issuer: null,
        errorMessage: "Your server took too long to answer.",
      });
    });

    socket.on("error", (err) => {
      socket.destroy();
      resolve({
        status: "error",
        expiryDate: null,
        daysRemaining: null,
        issuer: null,
        errorMessage: err.message || "We couldn't open a secure connection to your site.",
      });
    });
  });
}

/**
 * Extracts a registrable domain from a hostname (best-effort) and queries RDAP.
 * Returns "unknown" if TLD is unsupported, redacted, or rate-limited.
 */
export async function inspectDomainRdap(rawUrl: string): Promise<ExpiryInspectionResult> {
  const validation = await validateApplicationUrl(rawUrl);
  if (!validation.valid || !validation.normalizedUrl) {
    return {
      status: "error",
      expiryDate: null,
      daysRemaining: null,
      issuer: null,
      errorMessage: validation.error || "Pulse can't check this address because it isn't public.",
    };
  }

  const hostname = new URL(validation.normalizedUrl).hostname.toLowerCase();
  const { domain, sharedHost } = registrableDomain(hostname);
  if (sharedHost) {
    return {
      status: "unknown",
      expiryDate: null,
      daysRemaining: null,
      issuer: null,
      errorMessage: "This address belongs to your hosting company, so you don't need to renew it.",
      permanent: true,
    };
  }
  if (!domain) {
    return {
      status: "unknown",
      expiryDate: null,
      daysRemaining: null,
      issuer: null,
      errorMessage: "Cannot determine registrable domain.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      signal: controller.signal,
      headers: { Accept: "application/rdap+json, application/json" },
    });
    clearTimeout(timer);

    if (res.status === 404) {
      return {
        status: "unknown",
        expiryDate: null,
        daysRemaining: null,
        issuer: null,
        errorMessage: "We can't look up the expiry date for this kind of domain.",
      };
    }

    if (res.status === 429) {
      return {
        status: "unknown",
        expiryDate: null,
        daysRemaining: null,
        issuer: null,
        errorMessage: "Too many lookups right now. Try again later.",
      };
    }

    if (!res.ok) {
      return {
        status: "unknown",
        expiryDate: null,
        daysRemaining: null,
        issuer: null,
        errorMessage: "The domain lookup didn't work. Try again later.",
      };
    }

    const data = (await res.json()) as {
      events?: Array<{ eventAction?: string; eventDate?: string }>;
    };

    const expirationEvent = data.events?.find(
      (e) => e.eventAction === "expiration" && typeof e.eventDate === "string"
    );

    if (!expirationEvent?.eventDate) {
      return {
        status: "unknown",
        expiryDate: null,
        daysRemaining: null,
        issuer: null,
        errorMessage: "The company you bought the domain from doesn't make the date public.",
      };
    }

    const expiryDate = new Date(expirationEvent.eventDate).toISOString();
    const { status, daysRemaining } = computeExpiryStatus(expiryDate);

    return {
      status,
      expiryDate,
      daysRemaining,
      issuer: "RDAP Registry",
      errorMessage: null,
    };
  } catch (err: unknown) {
    clearTimeout(timer);
    return {
      status: "unknown",
      expiryDate: null,
      daysRemaining: null,
      issuer: null,
      errorMessage:
        err instanceof Error && err.name === "AbortError"
          ? "The domain lookup took too long. Try again later."
          : "The domain lookup isn't working right now.",
    };
  }
}

export function determineReminderThreshold(
  daysRemaining: number | null
): "30d" | "7d" | "1d" | "expired" | null {
  if (daysRemaining === null) return null;
  if (daysRemaining <= 0) return "expired";
  if (daysRemaining <= 1) return "1d";
  if (daysRemaining <= 7) return "7d";
  if (daysRemaining <= 30) return "30d";
  return null;
}
