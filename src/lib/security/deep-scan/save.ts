import type { SupabaseClient } from "@supabase/supabase-js";
import { runDeepScan } from "@/lib/security/deep-scan";
import { saveFindings } from "@/lib/security/save-findings";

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
export async function deepScanApp(admin: Admin, app: { id: string; user_id: string; url: string }): Promise<{ scanId?: string; error?: string }> {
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
    const saved = await saveFindings(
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
    await finish({
      status: "completed",
      error_message: result.blocked ? "Your hosting's protection stopped the scan part way, so some checks are missing." : null,
      request_count: result.requestCount,
      findings_count: saved.open.critical + saved.open.high + saved.open.medium + saved.open.low,
      critical_count: saved.open.critical,
      high_count: saved.open.high,
      medium_count: saved.open.medium,
      low_count: saved.open.low,
    });
    return { scanId: scan.id };
  } catch (err: unknown) {
    console.error(`[DeepScan] App ${app.id}:`, err instanceof Error ? err.message : "unknown");
    const message = "The scan couldn't finish. Please try again.";
    await finish({ status: "failed", error_message: message });
    return { error: message };
  }
}
