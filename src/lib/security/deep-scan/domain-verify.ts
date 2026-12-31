import { describeStatusCode } from "@/lib/plain-words";
import dns from "node:dns/promises";
import crypto from "node:crypto";
import { validateApplicationUrl } from "@/lib/security/url-validator";
import { publicFetch, readText } from "@/lib/security/safe-http";

export function generateVerificationToken(): string {
  return `pulse-verify=${crypto.randomBytes(16).toString("hex")}`;
}

export async function verifyDomainOwnership(
  appUrl: string,
  expectedToken: string,
  method: "well_known" | "dns_txt"
): Promise<{ verified: boolean; error?: string }> {
  const validation = await validateApplicationUrl(appUrl);
  if (!validation.valid || !validation.normalizedUrl) {
    return { verified: false, error: validation.error || "Invalid application URL." };
  }

  const parsed = new URL(validation.normalizedUrl);

  if (method === "well_known") {
    const verifyUrl = `${parsed.origin}/.well-known/pulse-verify.txt`;
    const checkValidation = await validateApplicationUrl(verifyUrl);
    if (!checkValidation.valid) {
      return { verified: false, error: "Pulse can't check this address because it isn't public." };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await publicFetch(verifyUrl, {
        method: "GET",
        signal: controller.signal,
        headers: { "User-Agent": "PulseScanner/1.0" },
      });
      clearTimeout(timer);
      if (!res.ok) {
        return { verified: false, error: `We couldn't open the file on your site: ${describeStatusCode(res.status)}.` };
      }
      const text = (await readText(res, 4096)).trim();
      if (text.includes(expectedToken)) {
        return { verified: true };
      }
      return { verified: false, error: "We opened the file, but the code inside doesn't match." };
    } catch {
      clearTimeout(timer);
      return { verified: false, error: "We couldn't open /.well-known/pulse-verify.txt on your site." };
    }
  }

  // DNS TXT verification at _pulse-verify.<domain>
  try {
    const txtHost = `_pulse-verify.${parsed.hostname}`;
    const records = await dns.resolveTxt(txtHost);
    const flat = records.map((r) => r.join("")).join("\n");
    if (flat.includes(expectedToken)) {
      return { verified: true };
    }
    return { verified: false, error: `We found the domain setting, but the code in it doesn't match. We looked at ${txtHost}.` };
  } catch {
    return { verified: false, error: `We couldn't find the domain setting yet. It can take an hour to appear. We looked at _pulse-verify.${parsed.hostname}.` };
  }
}
