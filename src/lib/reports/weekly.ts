import type { SupabaseClient } from "@supabase/supabase-js";
import { getVerifiedAt } from "@/lib/domain-verification";
import { computeProtectionLevels } from "@/lib/protection-levels";
import { calculateMonitoringStats, mergeAppMonitoringData } from "@/lib/monitoring/stats";
import { fetchAllChecksSince } from "@/lib/monitoring/fetch-checks";

export interface WeeklyReportRecord {
  id: string;
  user_id: string;
  period_start: string;
  period_end: string;
  period_key: string;
  apps_monitored: number;
  uptime_percentage: number | null;
  avg_response_time: number | null;
  downtime_incidents: number;
  recovery_events: number;
  new_findings: number;
  resolved_findings: number;
  upcoming_expiries: number;
  recommended_actions: string[];
  email_sent: boolean;
  created_at: string;
}

interface Incident {
  id: string;
  application_id: string;
  status: string;
  started_at: string;
  resolved_at: string | null;
}

export function getIsoWeekKey(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

/**
 * Builds and stores the 7-day report for one user, once per ISO week.
 * Used by the dashboard button (user-scoped client) and the weekly cron (admin client);
 * every query filters by `userId` or that user's app ids, so it is safe with either client.
 */
export async function buildWeeklyReportForUser(
  supabase: SupabaseClient<any, any, any>,
  userId: string,
  now: Date = new Date()
): Promise<{ report?: WeeklyReportRecord; duplicate?: boolean; error?: string }> {
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const periodKey = getIsoWeekKey(now);

  // Prevent duplicate reports for the same user and reporting period
  const { data: existing } = await supabase
    .from("weekly_reports")
    .select("*")
    .eq("user_id", userId)
    .eq("period_key", periodKey)
    .maybeSingle();

  if (existing) {
    return { report: existing as WeeklyReportRecord, duplicate: true };
  }

  const { data: apps } = await supabase
    .from("applications")
    .select("id, name, url, health_check_enabled, health_check_path, github_repository_url")
    .eq("user_id", userId);

  const appIds = (apps || []).map((a: { id: string }) => a.id);

  let uptimePercentage: number | null = null;
  let avgResponseTime: number | null = null;
  let downtimeIncidents = 0;
  let recoveryEvents = 0;
  let newFindings = 0;
  let resolvedFindings = 0;

  let openErrorGroupsCount = 0;
  let failingBuildsCount = 0;
  let noTestsCount = 0;

  if (appIds.length > 0) {
    // Also outages that began earlier: one that lasted into this week was an outage this week
    const weekStart = sevenDaysAgo.toISOString();
    const duringWeek = `started_at.gte.${weekStart},resolved_at.gte.${weekStart},status.eq.open`;
    const [{ websiteChecks, healthChecks }, incidentsRes, hcIncidentsRes, findingsRes, openErrorsRes, repoStatusRes] = await Promise.all([
      fetchAllChecksSince(supabase, appIds, sevenDaysAgo.toISOString()),
      supabase
        .from("monitoring_incidents")
        .select("id, application_id, status, started_at, resolved_at")
        .eq("user_id", userId)
        .or(duringWeek),
      supabase
        .from("health_check_incidents")
        .select("id, application_id, status, started_at, resolved_at")
        .eq("user_id", userId)
        .or(duringWeek),
      supabase
        .from("security_findings")
        .select("id, status, created_at, resolved_at")
        .in("application_id", appIds)
        .gte("created_at", sevenDaysAgo.toISOString()),
      supabase
        .from("error_groups")
        .select("id", { count: "exact", head: true })
        .in("application_id", appIds)
        .eq("status", "open"),
      supabase
        .from("repo_status")
        .select("repository_full_name, last_run_conclusion, last_deploy_state, tests_present")
        .in("application_id", appIds),
    ]);

    // An outage left open by a check that was turned off long ago says nothing about this week
    const stillWatched = (incidents: Incident[] | null, checks: { application_id?: string }[]) => {
      const checked = new Set(checks.map((c) => c.application_id));
      return (incidents || []).filter((i) => i.status !== "open" || i.started_at >= weekStart || checked.has(i.application_id));
    };
    const merged = mergeAppMonitoringData(
      websiteChecks,
      healthChecks,
      stillWatched(incidentsRes.data, websiteChecks),
      stillWatched(hcIncidentsRes.data, healthChecks)
    );
    const stats = calculateMonitoringStats(merged.checks, "7d", now.getTime());
    uptimePercentage = stats.uptimePercentage;
    avgResponseTime = stats.avgResponseTime;

    const incidents = merged.incidents;
    downtimeIncidents = incidents.length;
    recoveryEvents = incidents.filter((i: { status: string }) => i.status === "resolved").length;

    const findings = findingsRes.data || [];
    newFindings = findings.length;
    resolvedFindings = findings.filter((f: { status: string }) => f.status === "resolved").length;

    openErrorGroupsCount = openErrorsRes.count ?? 0;
    const repoStatuses = (repoStatusRes.data || []) as Array<{
      last_run_conclusion: string | null;
      last_deploy_state: string | null;
      tests_present: boolean;
    }>;
    failingBuildsCount = repoStatuses.filter(
      (r) => r.last_run_conclusion === "failure" || r.last_deploy_state === "failure" || r.last_deploy_state === "error"
    ).length;
    noTestsCount = repoStatuses.filter((r) => !r.tests_present).length;
  }

  const { count: upcomingExpiriesCount } = await supabase
    .from("expiry_items")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .in("status", ["expiring_soon", "expired"]);

  const recommendedActions: string[] = [];
  if (downtimeIncidents > 0) {
    recommendedActions.push(
      downtimeIncidents > recoveryEvents
        ? "Something in your app is still down. Open Monitoring to see what and since when."
        : "Your app went down this week. Open Monitoring to see when and why."
    );
  }
  if (newFindings > resolvedFindings) {
    recommendedActions.push("Open Security to see new issues and how to fix them.");
  }
  if ((upcomingExpiriesCount ?? 0) > 0) {
    recommendedActions.push("Something is about to expire. Open Expiry to see what to renew.");
  }
  if (openErrorGroupsCount > 0) {
    recommendedActions.push(`Your users hit ${openErrorGroupsCount} ${openErrorGroupsCount === 1 ? "error" : "different errors"} that ${openErrorGroupsCount === 1 ? "isn't" : "aren't"} fixed yet.`);
  }
  if (failingBuildsCount > 0) {
    recommendedActions.push(`The latest code change of ${failingBuildsCount} ${failingBuildsCount === 1 ? "project" : "projects"} didn't build or go live.`);
  }
  if (noTestsCount > 0) {
    recommendedActions.push(`${noTestsCount} ${noTestsCount === 1 ? "project has" : "projects have"} no automatic tests. Ask your developer to add a few.`);
  }

  const [verifiedAt, keysRes, reposRes] = await Promise.all([
    getVerifiedAt(supabase, appIds),
    supabase.from("ingest_keys").select("application_id").in("application_id", appIds).eq("kind", "ingest").is("revoked_at", null),
    supabase.from("github_repositories").select("application_id").in("application_id", appIds),
  ]);
  const has = (rows: { application_id: string }[] | null, id: string) => (rows ?? []).some((r) => r.application_id === id);
  for (const app of (apps || []) as Array<{
    id: string;
    name: string;
    url: string;
    health_check_enabled?: boolean;
    health_check_path?: string | null;
    github_repository_url?: string | null;
  }>) {
    const prot = computeProtectionLevels({
      hasUrl: Boolean(app.url),
      domainVerifiedAt: verifiedAt.get(app.id) ?? null,
      healthCheckEnabled: Boolean(app.health_check_enabled),
      healthCheckPath: app.health_check_path ?? null,
      hasActiveIngestKey: has(keysRes.data, app.id),
      hasGithubRepo: Boolean(app.github_repository_url) || has(reposRes.data, app.id),
    });
    const nextStep = prot.levels.find(
      (l) => l.status === "not_connected" && l.level !== 6
    );
    if (nextStep) {
      recommendedActions.push(`To protect ${app.name} better: ${nextStep.title}.`);
    }
  }

  if (recommendedActions.length === 0) {
    recommendedActions.push("Everything looks good. Nothing to do this week.");
  }

  const { data: inserted, error: insertError } = await supabase
    .from("weekly_reports")
    .insert({
      user_id: userId,
      period_start: sevenDaysAgo.toISOString(),
      period_end: now.toISOString(),
      period_key: periodKey,
      apps_monitored: appIds.length,
      uptime_percentage: uptimePercentage,
      avg_response_time: avgResponseTime,
      downtime_incidents: downtimeIncidents,
      recovery_events: recoveryEvents,
      new_findings: newFindings,
      resolved_findings: resolvedFindings,
      upcoming_expiries: upcomingExpiriesCount ?? 0,
      recommended_actions: recommendedActions,
      email_sent: false,
    })
    .select()
    .single();

  if (insertError) return { error: insertError.message };
  return { report: inserted as WeeklyReportRecord };
}
