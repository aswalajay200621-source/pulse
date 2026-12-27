"use server";

import { explainFinding } from "@/lib/explanations/engine";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getApplicationHealthScore } from "@/app/actions/health-score";
import { getProtectionLevels } from "@/app/actions/protection";
import { buildActivity, buildBranches, headline, type AppMapInput, type MapActivity, type MapBranch, type BranchState } from "@/lib/app-map";
import type { ApplicationRecord } from "@/lib/supabase/types";
import { buildStory, type Story, type StoryIncident } from "@/lib/story";

export interface AppMapAlert {
  id: string;
  severity: string;
  title: string;
  description: string;
  is_read: boolean;
  created_at: string;
}

export interface AppMapFinding {
  id: string;
  severity: string;
  title: string;
  problem: string;
  matters: string;
  fix: string;
  developerFix: string;
  where: string | null;
}

export interface AppMapData {
  app: ApplicationRecord;
  score: number | null;
  headline: { state: BranchState; text: string };
  branches: MapBranch[];
  activity: MapActivity[];
  /** Response times of the last 24 hours, oldest first (null = the check failed) */
  responseTimes: { at: string; ms: number | null }[];
  alerts: AppMapAlert[];
  findings: AppMapFinding[];
  lastScanAt: string | null;
  expiries: { name: string; category: string; days_remaining: number | null; expiry_date: string | null }[];
  domainVerified: boolean;
  repoLinked: boolean;
  /** The latest outage and everything around it, while it lasts and for a day after */
  story: Story | null;
  updates: { id: string; verdict: string; detected_at: string; reasons: string[] }[] | null;
}

/** Everything the app page shows at first, in one request (owner only). */
export async function getAppMap(applicationId: string): Promise<{ data?: AppMapData; error?: string }> {
  if (!isSupabaseConfigured()) return { error: "Supabase not configured." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Unauthorized" };

  const { data: app } = await supabase.from("applications").select("*").eq("id", applicationId).eq("user_id", user.id).maybeSingle();
  if (!app) return { error: "Application not found." };

  const now = Date.now();
  const dayAgo = new Date(now - 86_400_000).toISOString();
  const weekAgo = new Date(now - 7 * 86_400_000).toISOString();
  const mine = (table: string, columns: string) => supabase.from(table).select(columns).eq("application_id", app.id);
  const count = (table: string) => supabase.from(table).select("id", { count: "exact", head: true }).eq("application_id", app.id);

  const [
    checks, incidents, health, openErrors, latestError, lastError, keys, perf, beats, flows, windows,
    alerts, unread, findings, scans, deepScans, expiries, repo, repos, page, protection, score, updates, siteOutages, backendOutages,
  ] = await Promise.all([
    mine("monitoring_checks", "id, application_id, status, status_code, response_time, error_message, is_slow, checked_at")
      .gte("checked_at", dayAgo).order("checked_at", { ascending: false }).limit(500),
    mine("monitoring_incidents", "last_error, started_at").eq("status", "open").order("started_at", { ascending: false }).limit(1),
    mine("health_check_results", "status, status_code, error_message, response_excerpt, checked_at").order("checked_at", { ascending: false }).limit(1),
    count("error_groups").eq("status", "open"),
    mine("error_groups", "title").eq("status", "open").order("last_seen", { ascending: false }).limit(1),
    // Test errors sent from Pulse's own page don't show that the app is connected
    mine("error_groups", "last_seen").not("title", "like", "PulseTestError:%").order("last_seen", { ascending: false }).limit(1),
    count("ingest_keys").eq("kind", "ingest").is("revoked_at", null),
    supabase.rpc("perf_app_overview", { p_app_id: app.id, p_since: weekAgo }),
    mine("heartbeat_monitors", "name, status, last_ping_at, expected_interval_minutes, grace_minutes"),
    mine("flow_checks", "name, last_status, consecutive_failures").eq("enabled", true),
    mine("maintenance_windows", "title, starts_at, ends_at").gt("ends_at", new Date(now).toISOString()).order("starts_at", { ascending: true }),
    mine("alerts", "id, severity, title, description, is_read, created_at").order("created_at", { ascending: false }).limit(20),
    count("alerts").eq("is_read", false),
    mine("security_findings", "id, severity, title, affected_resource, source, rule_id, category, package_name, fixed_version").eq("status", "open").order("created_at", { ascending: false }).limit(500),
    mine("security_scans", "id, scan_status, scanned_at, findings_count").order("scanned_at", { ascending: false }).limit(5),
    mine("deep_scans", "id, status, started_at, findings_count").order("started_at", { ascending: false }).limit(5),
    mine("expiry_items", "name, category, days_remaining, expiry_date, status"),
    mine("repo_status", "repository_full_name, last_run_conclusion").limit(1),
    count("github_repositories"),
    mine("status_pages", "is_public, slug").limit(1),
    getProtectionLevels(app.id),
    getApplicationHealthScore(app.id),
    mine("app_updates", "id, verdict, detected_at, reasons").order("detected_at", { ascending: false }).limit(6),
    mine("monitoring_incidents", "started_at, resolved_at, last_error").order("started_at", { ascending: false }).limit(10),
    mine("health_check_incidents", "started_at, resolved_at, last_error").order("started_at", { ascending: false }).limit(10),
  ]);

  const rows = (r: { data: unknown; error: unknown }): any[] | null => (r.error ? null : ((r.data as any[]) ?? []));
  const total = (r: { count: number | null; error: unknown }) => (r.error ? null : (r.count ?? 0));
  const overview = rows(perf.error ? perf : { data: Array.isArray(perf.data) ? perf.data : [perf.data], error: null })?.[0];
  const levels = protection.data?.levels;
  const pages = rows(page);

  // Shown in everyday words; the Security page keeps the technical title for developers
  const explain = (f: any) =>
    explainFinding({ ruleId: f.rule_id, category: f.category, source: f.source, severity: f.severity, title: f.title, affectedResource: f.affected_resource, packageName: f.package_name, fixedVersion: f.fixed_version });
  const worst = ["critical", "high", "medium", "low"];
  const rank = (severity: string) => (worst.includes(severity) ? worst.indexOf(severity) : worst.length);
  const securityIssues: AppMapFinding[] = (rows(findings) ?? [])
    .filter((f) => f.source !== "deep_scan")
    .sort((a, b) => rank(a.severity) - rank(b.severity))
    .slice(0, 30)
    .map((f) => {
      const x = explain(f);
      return { id: f.id, severity: f.severity, title: x.plainTitle, problem: x.whatHappened, matters: x.whyItMatters, fix: x.howToFix, developerFix: x.developerFix, where: f.affected_resource };
    });
  const input: AppMapInput = {
    app: app as ApplicationRecord,
    checks: rows(checks),
    openIncidents: rows(incidents),
    healthChecks: rows(health),
    openErrors: total(openErrors),
    latestError: rows(latestError)?.[0] ?? null,
    activeKeys: total(keys),
    lastErrorAt: lastError.error ? undefined : (rows(lastError)?.[0]?.last_seen ?? null),
    perf: perf.error ? null : { views: Number(overview?.views ?? 0), lcp_p75: overview?.lcp_p75 == null ? null : Number(overview.lcp_p75) },
    heartbeats: rows(beats),
    flows: rows(flows),
    windows: rows(windows),
    alerts: rows(alerts),
    unreadAlerts: total(unread),
    findings: rows(findings),
    scans: rows(scans),
    deepScans: rows(deepScans),
    expiries: rows(expiries),
    repo: rows(repo)?.[0] ?? null,
    repoLinked: app.github_repository_url ? true : repos.error ? null : (repos.count ?? 0) > 0,
    updates: rows(updates),
    protection: levels
      ? {
          connected: levels.filter((l) => l.status !== "not_connected").length,
          total: levels.length,
          attention: levels.filter((l) => l.status === "needs_attention").map((l) => `level ${l.level}`),
        }
      : null,
    statusPage: pages ? (pages[0] ?? null) : undefined,
    nowMs: now,
  };
  const branches = buildBranches(input);

  const outages = (kind: StoryIncident["kind"], list: any[] | null): StoryIncident[] =>
    (list ?? []).map((o) => ({ kind, startedAt: o.started_at, endedAt: o.resolved_at, reason: o.last_error }));
  // A check that was turned off never closes its outage, so it no longer says anything about today
  const open = [
    ...(app.monitoring_enabled ? outages("site", rows(siteOutages)) : []),
    ...(app.monitoring_enabled && app.health_check_enabled ? outages("backend", rows(backendOutages)) : []),
  ];
  const base = buildStory(open, now);
  let story: Story | null = null;
  if (base) {
    const until = base.endedAt ?? new Date(now).toISOString();
    const [errorsThen, loginsThen, updateBefore] = await Promise.all([
      count("error_events").gte("occurred_at", base.startedAt).lte("occurred_at", until),
      supabase.from("flow_check_results").select("id, flow_checks!inner(application_id)", { count: "exact", head: true })
        .eq("flow_checks.application_id", app.id).eq("ok", false).gte("checked_at", base.startedAt).lte("checked_at", until),
      count("app_updates").neq("verdict", "first").lte("detected_at", base.startedAt).gte("detected_at", new Date(new Date(base.startedAt).getTime() - 3_600_000).toISOString()),
    ]);
    story = { ...base, errors: errorsThen.count ?? 0, loginFailed: (loginsThen.count ?? 0) > 0, afterUpdate: (updateBefore.count ?? 0) > 0 };
  }

  return {
    data: {
      app: input.app,
      score: score.data?.score ?? null,
      headline: headline(branches),
      branches,
      activity: buildActivity(input),
      responseTimes: (input.checks ?? []).map((c) => ({ at: c.checked_at, ms: c.status === "down" ? null : c.response_time })).reverse(),
      alerts: rows(alerts) ?? [],
      findings: securityIssues,
      lastScanAt: rows(scans)?.[0]?.scanned_at ?? null,
      expiries: rows(expiries) ?? [],
      domainVerified: Boolean(protection.data?.domainVerified),
      repoLinked: Boolean(input.repoLinked),
      story,
      updates: rows(updates),
    },
  };
}
