"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { buildWeeklyReportForUser, type WeeklyReportRecord } from "@/lib/reports/weekly";

export type { WeeklyReportRecord };

export async function getWeeklyReports(): Promise<{
  reports?: WeeklyReportRecord[];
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
  return { reports: (data || []) as WeeklyReportRecord[] };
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

  const result = await buildWeeklyReportForUser(supabase, user.id);
  if (result.report && !result.duplicate) revalidatePath("/dashboard/reports");
  return result;
}
