"use server";

import { createClient } from "@/lib/supabase/server";
import {
  splitMonitoringStats,
  mergeAppMonitoringData,
  type MonitoringStats,
  type MonitoringWindow,
} from "@/lib/monitoring/stats";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import { fetchAllChecksSince } from "@/lib/monitoring/fetch-checks";
import type {
  ApplicationRecord,
  MonitoringCheckRecord,
  MonitoringIncidentRecord,
} from "@/lib/supabase/types";

export interface MonitoringDashboardData {
  applications: ApplicationRecord[];
  checksByApp: Record<string, MonitoringCheckRecord[]>;
  incidents: MonitoringIncidentRecord[];
  statsByApp: Record<string, { website: MonitoringStats; backend: MonitoringStats }>;
}

export async function getMonitoringDashboardData(
  window: MonitoringWindow = "24h"
): Promise<{ data?: MonitoringDashboardData; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { error: "Unauthorized" };
  }

  const { data: apps, error: appsError } = await supabase
    .from("applications")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (appsError) {
    return { error: appsError.message };
  }

  const applications = (apps || []) as ApplicationRecord[];
  const appIds = applications.map((a) => a.id);

  if (appIds.length === 0) {
    return {
      data: {
        applications: [],
        checksByApp: {},
        incidents: [],
        statsByApp: {},
      },
    };
  }

  // Only the chosen window (24h / 7d / 30d), and only the columns the page uses.
  // (Loading 30 days of every column for every view made this page take ~8 s.)
  const windowDays = window === "30d" ? 30 : window === "7d" ? 7 : 1;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

  const [{ websiteChecks, healthChecks }, incidentsRes, hcIncidentsRes] = await Promise.all([
    fetchAllChecksSince(
      supabase,
      appIds,
      since,
      "id, application_id, status, status_code, response_time, error_message, is_slow, checked_at"
    ),
    supabase
      .from("monitoring_incidents")
      .select("*")
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .limit(50),
    supabase
      .from("health_check_incidents")
      .select("id, application_id, user_id, status, started_at, resolved_at, last_error, consecutive_failures")
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .limit(50),
  ]);

  const merged = mergeAppMonitoringData(
    websiteChecks,
    healthChecks,
    (incidentsRes.data || []) as MonitoringIncidentRecord[],
    (hcIncidentsRes.data || []) as MonitoringIncidentRecord[]
  );
  const checks = merged.checks;
  const incidents = merged.incidents;

  const checksByApp: Record<string, MonitoringCheckRecord[]> = {};
  const statsByApp: MonitoringDashboardData["statsByApp"] = {};

  for (const app of applications) {
    const appChecks = checks.filter((c) => c.application_id === app.id);
    checksByApp[app.id] = appChecks;
    statsByApp[app.id] = splitMonitoringStats(appChecks, window);
  }

  return {
    data: {
      applications,
      checksByApp,
      incidents,
      statsByApp,
    },
  };
}

export async function probeApplicationNow(applicationId: string): Promise<{
  success: boolean;
  error?: string;
  result?: {
    ok: boolean;
    status: string;
    responseTimeMs: number | null;
    errorMessage: string | null;
  };
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Unauthorized" };
  }

  const { data: app, error: appError } = await supabase
    .from("applications")
    .select("*")
    .eq("id", applicationId)
    .eq("user_id", user.id)
    .single();

  if (appError || !app) {
    return { success: false, error: "Application not found" };
  }
  // Every press opens the site, so nobody can use Pulse to flood one
  if (!(await checkPublicRateLimit("check-now", user.id, 10, 10 * 60_000))) {
    return { success: false, error: "You checked a lot just now. Wait 10 minutes and try again. Pulse keeps checking by itself." };
  }

  const { safeFetchWithSsrfProtection, recordCheckAndEvaluateHealth } = await import("@/lib/monitoring/engine");
  const { createAdminClient } = await import("@/lib/supabase/admin");

  const { secondOpinion, weighOpinions } = await import("@/lib/monitoring/second-opinion");
  let checkResult = await safeFetchWithSsrfProtection(app.url);
  if (!checkResult.ok) {
    // Same rule as the automatic checks: one failed visit is never enough to say "down"
    await new Promise((r) => setTimeout(r, 5000));
    checkResult = weighOpinions(...(await Promise.all([safeFetchWithSsrfProtection(app.url), secondOpinion(app.url)])));
  }
  const admin = createAdminClient();
  // During maintenance, show the result but don't record it (it could open an incident)
  const { getActiveMaintenance } = await import("@/lib/monitoring/maintenance");
  if (!(await getActiveMaintenance(admin, app.id)).has(`${app.id}:${user.id}`)) {
    await recordCheckAndEvaluateHealth(admin, app as ApplicationRecord, checkResult, undefined, "website");
  }

  return {
    success: true,
    result: {
      ok: checkResult.ok,
      status: checkResult.status,
      responseTimeMs: checkResult.responseTimeMs,
      errorMessage: checkResult.errorMessage,
    },
  };
}
