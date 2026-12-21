import type { SupabaseClient } from "@supabase/supabase-js";

export const MAX_WINDOW_DAYS = 7;

export interface WindowTimes {
  starts_at: string;
  ends_at: string;
}

export type WindowState = "active" | "upcoming" | "past";

export function windowState(w: WindowTimes, nowMs: number = Date.now()): WindowState {
  if (nowMs >= new Date(w.ends_at).getTime()) return "past";
  return nowMs >= new Date(w.starts_at).getTime() ? "active" : "upcoming";
}

/** Returns a message for the user, or null when the input is fine. */
export function validateWindow(
  input: { title: string; startsAt: string; endsAt: string },
  nowMs: number = Date.now()
): string | null {
  const title = (input.title || "").trim();
  if (title.length < 2 || title.length > 80) return "Give it a short name (2 to 80 characters).";
  const start = new Date(input.startsAt).getTime();
  const end = new Date(input.endsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "Pick a start and an end time.";
  if (end <= start) return "The end must be after the start.";
  if (end <= nowMs) return "The end time has already passed.";
  if (end - start > MAX_WINDOW_DAYS * 86_400_000) return `A window can be at most ${MAX_WINDOW_DAYS} days long.`;
  return null;
}

/**
 * Keys ("appId:userId") of apps in maintenance right now. The user id is part of the key so a
 * window only counts when it belongs to the app's owner. If the lookup fails, nothing is
 * treated as in maintenance: monitoring keeps running.
 */
export async function getActiveMaintenance(
  admin: SupabaseClient<any, any, any>,
  applicationId?: string
): Promise<Set<string>> {
  const now = new Date().toISOString();
  let query = admin
    .from("maintenance_windows")
    .select("application_id, user_id")
    .lte("starts_at", now)
    .gt("ends_at", now);
  if (applicationId) query = query.eq("application_id", applicationId);
  const { data, error } = await query;
  if (error) {
    console.error("[Maintenance] Lookup failed, monitoring continues:", error.message);
    return new Set();
  }
  return new Set((data || []).map((w) => `${w.application_id}:${w.user_id}`));
}
