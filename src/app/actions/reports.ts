"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildWeeklyReportForUser, getIsoWeekKey, type WeeklyReportRecord } from "@/lib/reports/weekly";

export type { WeeklyReportRecord };

export async function getWeeklyReports(): Promise<{
  reports?: WeeklyReportRecord[];
  /** There is one report per week, so the button is only useful when this is false. */
  hasThisWeek?: boolean;
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("weekly_reports")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(24);

  if (error) return { error: error.message };
  const reports = (data || []) as WeeklyReportRecord[];
  return { reports, hasThisWeek: reports.some((r) => r.period_key === getIsoWeekKey()) };
}

export async function generateWeeklyReport(): Promise<{
  report?: WeeklyReportRecord;
  duplicate?: boolean;
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const result = await buildWeeklyReportForUser(createAdminClient(), user.id);
  if (result.report && !result.duplicate) revalidatePath("/dashboard/reports");
  return result;
}
