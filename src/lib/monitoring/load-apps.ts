import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApplicationRecord } from "@/lib/supabase/types";

const PAGE = 1000; // Supabase returns at most this many rows at a time

/** Every app with checks on, starting at a random one: if a run is cut short, it isn't always the same apps that miss out. */
export async function loadMonitoredApps(admin: SupabaseClient<any, any, any>): Promise<ApplicationRecord[]> {
  const apps: ApplicationRecord[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("applications")
      .select("*")
      .eq("monitoring_enabled", true)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Failed to load applications: ${error.message}`);
    apps.push(...((data || []) as ApplicationRecord[]));
    if (!data || data.length < PAGE) break;
  }
  const start = Math.floor(Math.random() * apps.length);
  return [...apps.slice(start), ...apps.slice(0, start)];
}
