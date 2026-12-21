"use server";

import { createClient } from "@/lib/supabase/server";
import { validateWindow } from "@/lib/monitoring/maintenance";

const MAX_OPEN_WINDOWS = 20;

export interface MaintenanceWindow {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
}

async function currentUser() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  return error || !data.user ? null : { supabase, userId: data.user.id };
}

export async function getMaintenanceWindows(
  applicationId: string
): Promise<{ data?: MaintenanceWindow[]; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { error: "Please sign in." };
  const { data, error } = await auth.supabase
    .from("maintenance_windows")
    .select("id, title, starts_at, ends_at")
    .eq("application_id", applicationId)
    .eq("user_id", auth.userId)
    .order("starts_at", { ascending: false })
    .limit(50);
  return error ? { error: "We couldn't load maintenance windows." } : { data: data || [] };
}

export async function createMaintenanceWindow(
  applicationId: string,
  input: { title: string; startsAt: string; endsAt: string }
): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const invalid = validateWindow(input);
  if (invalid) return { success: false, error: invalid };

  const { data: app } = await auth.supabase
    .from("applications")
    .select("id")
    .eq("id", applicationId)
    .eq("user_id", auth.userId)
    .maybeSingle();
  if (!app) return { success: false, error: "Application not found." };

  const { count } = await auth.supabase
    .from("maintenance_windows")
    .select("id", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .eq("user_id", auth.userId)
    .gt("ends_at", new Date().toISOString());
  if ((count ?? 0) >= MAX_OPEN_WINDOWS) {
    return { success: false, error: `At most ${MAX_OPEN_WINDOWS} upcoming windows per app.` };
  }

  const { error } = await auth.supabase.from("maintenance_windows").insert({
    application_id: applicationId,
    user_id: auth.userId,
    title: input.title.trim(),
    starts_at: new Date(input.startsAt).toISOString(),
    ends_at: new Date(input.endsAt).toISOString(),
  });
  return error ? { success: false, error: "We couldn't save this window. Try again." } : { success: true };
}

/** Ends a running window now, so checks start again. */
export async function endMaintenanceWindow(id: string): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const now = new Date().toISOString();
  const { data, error } = await auth.supabase
    .from("maintenance_windows")
    .update({ ends_at: now })
    .eq("id", id)
    .eq("user_id", auth.userId)
    .lte("starts_at", now)
    .gt("ends_at", now)
    .select("id");
  return error || !data?.length
    ? { success: false, error: "We couldn't end this window. Refresh and try again." }
    : { success: true };
}

export async function deleteMaintenanceWindow(id: string): Promise<{ success: boolean; error?: string }> {
  const auth = await currentUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const { error } = await auth.supabase
    .from("maintenance_windows")
    .delete()
    .eq("id", id)
    .eq("user_id", auth.userId);
  return error ? { success: false, error: "We couldn't delete this window." } : { success: true };
}
