"use server";

import { createClient } from "@/lib/supabase/server";
import {
  calculateMonitoringStats,
  type MonitoringStats,
  type MonitoringWindow,
} from "@/lib/monitoring/stats";
import type {
  ApplicationRecord,
  MonitoringCheckRecord,
  MonitoringIncidentRecord,
} from "@/lib/supabase/types";

export interface MonitoringDashboardData {
  applications: ApplicationRecord[];
  checksByApp: Record<string, MonitoringCheckRecord[]>;
  incidents: MonitoringIncidentRecord[];
  statsByApp: Record<string, MonitoringStats>;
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

  // Fetch last 30 days of checks for user's applications
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [checksRes, incidentsRes, hcRes, hcIncidentsRes] = await Promise.all([
    supabase
      .from("monitoring_checks")
      .select("*")
      .in("application_id", appIds)
      .gte("checked_at", thirtyDaysAgo)
      .order("checked_at", { ascending: false })
      .limit(1000),
    supabase
      .from("monitoring_incidents")
      .select("*")
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .limit(50),
    supabase
      .from("health_check_results")
      .select("id, application_id, status, status_code, error_message, checked_at")
      .in("application_id", appIds)
      .gte("checked_at", thirtyDaysAgo)
      .order("checked_at", { ascending: false })
      .limit(500),
    supabase
      .from("health_check_incidents")
      .select("id, application_id, user_id, status, started_at, resolved_at, last_error, consecutive_failures")
      .eq("user_id", user.id)
      .order("started_at", { ascending: false })
      .limit(50),
  ]);

  const websiteChecks = (checksRes.data || []) as MonitoringCheckRecord[];
  const healthChecks: MonitoringCheckRecord[] = (hcRes.data || []).map((h: {
    id: string;
    application_id: string;
    status: string;
    status_code: number | null;
    error_message: string | null;
    checked_at: string;
  }) => ({
    id: h.id,
    application_id: h.application_id,
    status: h.status === "healthy" ? "online" : "down",
    status_code: h.status_code,
    response_time: null,
    is_slow: false,
    error_message: h.error_message,
    job_id: null,
    checked_at: h.checked_at,
  }));

  const checks = [...websiteChecks, ...healthChecks].sort(
    (a, b) => new Date(b.checked_at).getTime() - new Date(a.checked_at).getTime()
  );

  const incidents = [
    ...((incidentsRes.data || []) as MonitoringIncidentRecord[]),
    ...((hcIncidentsRes.data || []) as MonitoringIncidentRecord[]),
  ].sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

  const checksByApp: Record<string, MonitoringCheckRecord[]> = {};
  const statsByApp: Record<string, MonitoringStats> = {};

  for (const app of applications) {
    const appChecks = checks.filter((c) => c.application_id === app.id);
    checksByApp[app.id] = appChecks;
    statsByApp[app.id] = calculateMonitoringStats(appChecks, window);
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

  const { safeFetchWithSsrfProtection, recordCheckAndEvaluateHealth } = await import("@/lib/monitoring/engine");
  const { createAdminClient } = await import("@/lib/supabase/admin");

  const checkResult = await safeFetchWithSsrfProtection(app.url);
  const admin = createAdminClient();
  await recordCheckAndEvaluateHealth(admin, app as ApplicationRecord, checkResult, undefined, "website");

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
