import type { SupabaseClient } from "@supabase/supabase-js";
import { runDeepScan } from "@/lib/security/deep-scan";
import { saveFindings } from "@/lib/security/save-findings";
import { settingIssue, tellAboutNewIssues } from "@/lib/security/site-settings";

type Admin = SupabaseClient<any, any, any>;

/** A scan the server cut off would otherwise stay "running" and block every scan after it. */
export async function closeStuckDeepScans(admin: Admin, applicationId?: string): Promise<void> {
  let q = admin
    .from("deep_scans")
    .update({ status: "failed", error_message: "The scan took too long.", completed_at: new Date().toISOString() })
    .eq("status", "running")
    .lt("started_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if (applicationId) q = q.eq("application_id", applicationId);
  await q;
}

/** Runs a Deep Scan, saves what it found and keeps the log. The caller has checked ownership and consent. */
export async function deepScanApp(admin: Admin, app: { id: string; user_id: string; name: string; url: string }): Promise<{ scanId?: string; error?: string }> {
  const { data: scan, error } = await admin
    .from("deep_scans")
    .insert({ application_id: app.id, user_id: app.user_id, status: "running" })
    .select("id")
    .single();
  if (error || !scan) return { error: "The scan couldn't start. Please try again." };

  const finish = (values: Record<string, unknown>) =>
    admin.from("deep_scans").update({ ...values, completed_at: new Date().toISOString() }).eq("id", scan.id);
  try {
    const result = await runDeepScan(app.url);
    // Copies of the normal scan's issues, saved by the first version of the Deep Scan
    await admin.from("security_findings").delete().eq("application_id", app.id).eq("source", "deep_scan").like("finding_key", `${app.id}:deep:header:%`);
    const settings = await saveFindings(admin, app.id, "header_check", result.settings.map(settingIssue), { complete: result.settingsRead });
    const deep = await saveFindings(
      admin,
      app.id,
      "deep_scan",
      result.findings.map((f) => ({
        key: f.findingKey,
        severity: f.severity,
        row: { category: "deep_scan", title: f.title, description: f.evidence, affected_resource: f.affectedUrl, rule_id: f.ruleId },
      })),
      { complete: result.complete }
    );
    const open = (level: keyof typeof deep.open) => deep.open[level] + settings.open[level];
    await finish({
      status: "completed",
      error_message: result.blocked ? "Your hosting's protection stopped the scan part way, so some checks are missing." : null,
      request_count: result.requestCount,
      findings_count: open("critical") + open("high") + open("medium") + open("low"),
      critical_count: open("critical"),
      high_count: open("high"),
      medium_count: open("medium"),
      low_count: open("low"),
    });
    // The normal scan won't see these as new any more, so the owner hears about them from here
    await tellAboutNewIssues(admin, app, settings.fresh);
    return { scanId: scan.id };
  } catch (err: unknown) {
    console.error(`[DeepScan] App ${app.id}:`, err instanceof Error ? err.message : "unknown");
    const message = "The scan couldn't finish. Please try again.";
    await finish({ status: "failed", error_message: message });
    return { error: message };
  }
}
