import type { SupabaseClient } from "@supabase/supabase-js";
import { severityCounts } from "@/lib/plain-words";
import { notifyOwner } from "@/lib/alerts/notify-owner";
import { scanRepository } from "@/lib/security/repo-scanner";
import { checkSecurityHeaders } from "@/lib/security/header-checker";
import { saveFindings, type FoundIssue, type SaveResult } from "@/lib/security/save-findings";
import type { ApplicationRecord, GithubRepositoryRecord } from "@/lib/supabase/types";

type Admin = SupabaseClient<any, any, any>;

/** The normal security scan of one app: its website settings, and its code when GitHub is linked. */
export async function scanApp(
  admin: Admin,
  app: ApplicationRecord,
  scanType: "manual" | "scheduled" | "triggered",
  customKey?: string
): Promise<{ appId: string; scanId: string; status: string }> {
  // At most one scheduled scan per app per hour
  const { data: scan, error } = await admin
    .from("security_scans")
    .insert({
      application_id: app.id,
      user_id: app.user_id,
      scan_status: "in_progress",
      scan_type: scanType,
      idempotency_key: customKey ? `${customKey}-${app.id}` : `scan-${app.id}-${Math.floor(Date.now() / 3_600_000)}`,
    })
    .select("id")
    .single();
  if (error || !scan) return { appId: app.id, scanId: "", status: error?.code === "23505" ? "skipped_duplicate" : "failed_to_create" };

  const startedAt = Date.now();
  try {
    const saved: SaveResult[] = [];

    // 1. The website itself
    const headers = await checkSecurityHeaders(app.url);
    if (headers.errorMessage) console.error(`[Scan] Website check of app ${app.id}:`, headers.errorMessage);
    saved.push(
      await saveFindings(admin, app.id, "header_check", headers.findings.map((f): FoundIssue => ({
        key: f.findingKey,
        severity: f.severity,
        row: { category: "security_header", title: f.title, description: f.description, rule_id: f.ruleId, affected_resource: f.actual, remediation: f.remediation },
      })), { scanId: scan.id, complete: !headers.errorMessage })
    );

    // 2. The code, when it is linked
    let codeError: string | null = null;
    const { data: repo } = await admin.from("github_repositories").select("*").eq("application_id", app.id).limit(1).maybeSingle();
    if (repo) {
      const r = repo as GithubRepositoryRecord;
      try {
        const code = await scanRepository(r.installation_id, r.owner_login, r.name, r.default_branch);
        codeError = code.error;
        saved.push(
          await saveFindings(admin, app.id, "secret_scan", code.secretFindings.map((f): FoundIssue => ({
            key: f.findingKey,
            severity: f.confidence === "high" ? "critical" : f.confidence === "medium" ? "high" : "medium",
            row: {
              repository_id: r.id, category: "secret_exposure", title: `Potential Secret: ${f.ruleName}`, description: f.description,
              file_path: f.filePath, line_number: f.lineNumber, masked_secret: f.maskedSecret, rule_id: f.ruleId,
              affected_resource: `${f.filePath}:${f.lineNumber}`, remediation: f.remediation,
            },
          })), { scanId: scan.id, complete: code.allRead }),
          await saveFindings(admin, app.id, "dependency_scan", code.dependencyFindings.map((f): FoundIssue => ({
            key: f.findingKey,
            severity: f.vulnerability.severity ?? "medium",
            row: {
              repository_id: r.id, category: "vulnerable_dependency", title: `${f.packageName}@${f.installedVersion} — ${f.vulnerability.id}`,
              description: f.vulnerability.summary || `Vulnerability ${f.vulnerability.id} found in ${f.packageName}@${f.installedVersion}.`,
              package_name: f.packageName, installed_version: f.installedVersion, fixed_version: f.vulnerability.fixedVersion,
              vuln_id: f.vulnerability.id, file_path: f.manifestFile, affected_resource: f.manifestFile,
              remediation: f.vulnerability.fixedVersion
                ? `Update ${f.packageName} to version ${f.vulnerability.fixedVersion} or later.`
                : `Check https://osv.dev/vulnerability/${encodeURIComponent(f.vulnerability.id)} for what to do.`,
            },
          })), { scanId: scan.id, complete: code.packagesChecked })
        );
      } catch (err) {
        // Trouble at GitHub must not throw away what the website check found
        codeError = err instanceof Error ? err.message : "The code couldn't be read.";
      }
    }

    const sum = (pick: (s: SaveResult) => number) => saved.reduce((n, s) => n + pick(s), 0);
    const counts = { critical: sum((s) => s.open.critical), high: sum((s) => s.open.high), medium: sum((s) => s.open.medium), low: sum((s) => s.open.low) };
    const total = counts.critical + counts.high + counts.medium + counts.low;

    await admin
      .from("security_scans")
      .update({
        scan_status: "completed",
        scanned_at: new Date().toISOString(),
        duration_ms: Date.now() - startedAt,
        findings_count: total,
        critical_count: counts.critical,
        high_count: counts.high,
        medium_count: counts.medium,
        low_count: counts.low,
        error_message: codeError ? `Your code couldn't be checked: ${codeError}`.slice(0, 300) : null,
      })
      .eq("id", scan.id);

    // Tell the owner only about something serious they haven't heard of
    const fresh = { critical: sum((s) => s.fresh.critical), high: sum((s) => s.fresh.high), medium: sum((s) => s.fresh.medium), low: sum((s) => s.fresh.low) };
    if (fresh.critical + fresh.high > 0) {
      const n = fresh.critical + fresh.high + fresh.medium + fresh.low;
      await notifyOwner(
        admin,
        {
          user_id: app.user_id,
          application_id: app.id,
          severity: fresh.critical > 0 ? "critical" : "high",
          title: `Security scan found ${n} new ${n === 1 ? "issue" : "issues"} in ${app.name}`,
          description: `${severityCounts(fresh)}. Open Security to see how to fix ${n === 1 ? "it" : "each one"}.`,
          tab: "security",
        },
        app
      );
    }
    return { appId: app.id, scanId: scan.id, status: "completed" };
  } catch (err: unknown) {
    console.error(`[Scan] App ${app.id}:`, err instanceof Error ? err.message : "unknown");
    await admin.from("security_scans").update({ scan_status: "failed", error_message: "The scan couldn't finish. Please try again." }).eq("id", scan.id);
    return { appId: app.id, scanId: scan.id, status: "failed" };
  }
}
