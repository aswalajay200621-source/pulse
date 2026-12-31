"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  generateVerificationToken,
  verifyDomainOwnership,
} from "@/lib/security/deep-scan/domain-verify";
import { closeStuckDeepScans, deepScanApp } from "@/lib/security/deep-scan/save";
import type { SecurityFindingRecord } from "@/app/actions/security";

export interface DomainVerificationRecord {
  id: string;
  application_id: string;
  user_id: string;
  token: string;
  method: "well_known" | "dns_txt" | null;
  verified_at: string | null;
  expires_at: string | null;
}

export interface DeepScanAuditRecord {
  id: string;
  application_id: string;
  status: "running" | "completed" | "failed";
  request_count: number;
  findings_count: number;
  critical_count: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
}

async function ownsApp(supabase: Awaited<ReturnType<typeof createClient>>, applicationId: string, userId: string): Promise<boolean> {
  const { data } = await supabase.from("applications").select("id").eq("id", applicationId).eq("user_id", userId).maybeSingle();
  return Boolean(data);
}

export async function getDeepScanState(applicationId: string): Promise<{
  verification?: DomainVerificationRecord | null;
  hasConsent?: boolean;
  weeklyEnabled?: boolean;
  scans?: DeepScanAuditRecord[];
  findings?: SecurityFindingRecord[];
  error?: string;
}> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { data: app } = await supabase
    .from("applications")
    .select("id, weekly_deep_scan_enabled")
    .eq("id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!app) return { error: "Application not found." };

  const [verRes, consentRes, scansRes, findingsRes] = await Promise.all([
    supabase
      .from("domain_verifications")
      .select("*")
      .eq("application_id", applicationId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("scan_consents")
      .select("id")
      .eq("application_id", applicationId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("deep_scans")
      .select("*")
      .eq("application_id", applicationId)
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .limit(20),
    supabase
      .from("security_findings")
      .select("*")
      .eq("application_id", applicationId)
      .in("source", ["deep_scan", "header_check"])
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  // Site settings are shared with the normal scan, so they count here once a Deep Scan has looked
  const scanned = (scansRes.data || []).some((s) => s.status === "completed");
  const worst = ["critical", "high", "medium", "low"];
  const findings = ((findingsRes.data || []) as SecurityFindingRecord[])
    .filter((f) => scanned || f.source === "deep_scan")
    .sort((a, b) => worst.indexOf(a.severity) - worst.indexOf(b.severity));

  return {
    verification: (verRes.data as DomainVerificationRecord | null) ?? null,
    hasConsent: !!consentRes.data,
    weeklyEnabled: !!app.weekly_deep_scan_enabled,
    scans: (scansRes.data || []) as DeepScanAuditRecord[],
    findings,
  };
}

export async function initDomainVerification(applicationId: string): Promise<{
  verification?: DomainVerificationRecord;
  error?: string;
}> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };
  if (!(await ownsApp(supabase, applicationId, user.id))) return { error: "Application not found." };

  const { data: existing } = await supabase
    .from("domain_verifications")
    .select("*")
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (existing) {
    return { verification: existing as DomainVerificationRecord };
  }

  const token = generateVerificationToken();
  const { data: created, error } = await createAdminClient()
    .from("domain_verifications")
    .insert({
      application_id: applicationId,
      user_id: user.id,
      token,
    })
    .select()
    .single();

  if (error) return { error: error.message };
  revalidatePath(`/dashboard/applications/${applicationId}`);
  return { verification: created as DomainVerificationRecord };
}

export async function checkDomainVerification(
  applicationId: string,
  method: "well_known" | "dns_txt"
): Promise<{ verified?: boolean; error?: string }> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const [{ data: app }, { data: ver }] = await Promise.all([
    supabase
      .from("applications")
      .select("id, url")
      .eq("id", applicationId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("domain_verifications")
      .select("*")
      .eq("application_id", applicationId)
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  if (!app || !ver) return { error: "Verification record not found." };

  const result = await verifyDomainOwnership(app.url, ver.token, method);
  if (!result.verified) {
    return { verified: false, error: result.error };
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  const admin = createAdminClient();
  const { error: saveError } = await admin
    .from("domain_verifications")
    .update({
      method,
      verified_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    .eq("id", ver.id);
  if (saveError) return { error: "We found the code, but couldn't save that. Please try again." };

  // The address may have been changed while we were looking: then this proves nothing about the new one
  const { data: current } = await admin.from("applications").select("url").eq("id", applicationId).maybeSingle();
  if (current?.url !== app.url) {
    await admin.from("domain_verifications").update({ method: null, verified_at: null, expires_at: null }).eq("id", ver.id);
    return { verified: false, error: "The app's web address changed while we were checking. Please try again." };
  }

  revalidatePath(`/dashboard/applications/${applicationId}`);
  return { verified: true };
}

export async function recordScanConsent(applicationId: string): Promise<{
  success?: boolean;
  error?: string;
}> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };
  if (!(await ownsApp(supabase, applicationId, user.id))) return { error: "Application not found." };

  const { error } = await supabase.from("scan_consents").upsert(
    {
      user_id: user.id,
      application_id: applicationId,
      consented_at: new Date().toISOString(),
    },
    { onConflict: "user_id,application_id" }
  );

  if (error) return { error: error.message };
  revalidatePath(`/dashboard/applications/${applicationId}`);
  return { success: true };
}

export async function toggleWeeklyDeepScan(
  applicationId: string,
  enabled: boolean
): Promise<{ success?: boolean; error?: string }> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { error } = await supabase
    .from("applications")
    .update({ weekly_deep_scan_enabled: enabled })
    .eq("id", applicationId)
    .eq("user_id", user.id);

  if (error) return { error: error.message };
  revalidatePath(`/dashboard/applications/${applicationId}`);
  return { success: true };
}

export async function triggerDeepScan(applicationId: string): Promise<{
  success?: boolean;
  scanId?: string;
  error?: string;
}> {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { data: app } = await supabase
    .from("applications")
    .select("id, url, name")
    .eq("id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!app) return { error: "Application not found." };

  // 1. Enforce domain verification (valid & not expired)
  const { data: ver } = await supabase
    .from("domain_verifications")
    .select("*")
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!ver || !ver.verified_at || !ver.expires_at || new Date(ver.expires_at) < new Date()) {
    return {
      error: "Domain ownership must be verified (and re-verified every 30 days) before running a deep scan.",
    };
  }

  // 2. Enforce owner consent
  const { data: consent } = await supabase
    .from("scan_consents")
    .select("id")
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!consent) {
    return { error: "Owner consent is required before running a deep scan." };
  }

  // 3. Enforce max 1 running scan per application
  const admin = createAdminClient();
  await closeStuckDeepScans(admin, applicationId);
  const { data: runningScan } = await supabase
    .from("deep_scans")
    .select("id")
    .eq("application_id", applicationId)
    .eq("status", "running")
    .maybeSingle();

  if (runningScan) {
    return { error: "A deep scan is already running for this application." };
  }

  // 4. Enforce max 2 scans per application per day
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: dailyCount } = await supabase
    .from("deep_scans")
    .select("*", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .gte("started_at", oneDayAgo);

  if ((dailyCount ?? 0) >= 2) {
    return { error: "Daily limit reached: maximum 2 deep scans per application per 24 hours." };
  }

  // 5. Users can't write scans or results themselves, so the server does
  const { scanId, error } = await deepScanApp(admin, { id: app.id, user_id: user.id, name: app.name, url: app.url });
  revalidatePath(`/dashboard/applications/${applicationId}`);
  return error ? { error } : { success: true, scanId };
}
