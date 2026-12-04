import type { SupabaseClient } from "@supabase/supabase-js";
import type { MonitoringCheckRecord } from "@/lib/supabase/types";
import type { RawHealthCheckRow } from "./stats";

const PAGE_SIZE = 1000;

/**
 * Paginates through all monitoring_checks and health_check_results since `sinceIso`
 * so 7d/30d uptime and daily bars never silently truncate at Supabase's 1,000-row cap.
 */
export async function fetchAllChecksSince(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  appIds: string[],
  sinceIso: string,
  selectWeb = "*",
  selectHealth = "id, application_id, status, status_code, error_message, checked_at"
): Promise<{
  websiteChecks: MonitoringCheckRecord[];
  healthChecks: RawHealthCheckRow[];
}> {
  if (appIds.length === 0) {
    return { websiteChecks: [], healthChecks: [] };
  }

  async function paginate<T>(table: string, selectCols: string): Promise<T[]> {
    const all: T[] = [];
    let from = 0;
    while (true) {
      const { data, error } = await supabase
        .from(table)
        .select(selectCols)
        .in("application_id", appIds)
        .gte("checked_at", sinceIso)
        .order("checked_at", { ascending: false })
        .range(from, from + PAGE_SIZE - 1);

      if (error || !data || data.length === 0) break;
      all.push(...(data as T[]));
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return all;
  }

  const [websiteChecks, healthChecks] = await Promise.all([
    paginate<MonitoringCheckRecord>("monitoring_checks", selectWeb),
    paginate<RawHealthCheckRow>("health_check_results", selectHealth),
  ]);

  return { websiteChecks, healthChecks };
}
