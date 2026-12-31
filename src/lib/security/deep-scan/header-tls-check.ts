import { checkSecurityHeaders, type HeaderCheckFinding } from "@/lib/security/header-checker";
import { inspectTlsCertificate } from "@/lib/expiry/checker";
import type { DeepScanFinding } from "./types";

export async function checkHeadersAndTls(appUrl: string): Promise<{ findings: DeepScanFinding[]; settings: HeaderCheckFinding[]; complete: boolean }> {
  const findings: DeepScanFinding[] = [];

  const [headerRes, tlsRes] = await Promise.all([
    checkSecurityHeaders(appUrl),
    inspectTlsCertificate(appUrl),
  ]);

  if (tlsRes.status === "expired") {
    findings.push({
      ruleId: "ssl-expired",
      severity: "critical",
      title: "SSL Certificate Expired",
      evidence: `TLS certificate expired on ${tlsRes.expiryDate || "unknown date"}.`,
      affectedUrl: appUrl,
      findingKey: "deep:tls:expired",
    });
  } else if (tlsRes.status === "error" && tlsRes.errorMessage) {
    findings.push({
      ruleId: "ssl-untrusted-chain",
      severity: "high",
      title: "TLS Certificate Verification Issue",
      evidence: tlsRes.errorMessage,
      affectedUrl: appUrl,
      findingKey: "deep:tls:untrusted",
    });
  }

  return { findings, settings: headerRes.findings, complete: !headerRes.errorMessage };
}
