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
    const page = (from: number, withCount: boolean) =>
      supabase
        .from(table)
        .select(selectCols, withCount ? { count: "exact" } : undefined)
        .in("application_id", appIds)
        .gte("checked_at", sinceIso)
        .order("checked_at", { ascending: false })
        .order("id", { ascending: false }) // stable order so pages never overlap or skip rows
        .range(from, from + PAGE_SIZE - 1);

    // First page also returns the total, then fetch the remaining pages in parallel
    // (one round trip for all of them instead of one per 1,000 rows).
    const first = await page(0, true);
    if (first.error || !first.data) return [];
    const all: T[] = [...(first.data as T[])];
    const total = first.count ?? all.length;
    if (total > PAGE_SIZE) {
      const rest = await Promise.all(
        Array.from({ length: Math.ceil(total / PAGE_SIZE) - 1 }, (_, i) => page((i + 1) * PAGE_SIZE, false))
      );
      for (const r of rest) if (!r.error && r.data) all.push(...(r.data as T[]));
    }
    return all;
  }

  const [websiteChecks, healthChecks] = await Promise.all([
    paginate<MonitoringCheckRecord>("monitoring_checks", selectWeb),
    paginate<RawHealthCheckRow>("health_check_results", selectHealth),
  ]);

  return { websiteChecks, healthChecks };
}
