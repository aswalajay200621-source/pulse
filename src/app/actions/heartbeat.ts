"use server";

import crypto from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export interface HeartbeatMonitorRecord {
  id: string;
  application_id: string;
  name: string;
  slug: string;
  expected_interval_minutes: number;
  grace_minutes: number;
  last_ping_at: string | null;
  status: string;
  created_at: string;
}

function generateHeartbeatSlug(): string {
  return crypto.randomBytes(18).toString("base64url");
}

export async function getHeartbeatMonitors(applicationId: string): Promise<{
  data?: HeartbeatMonitorRecord[];
  error?: string;
}> {
  if (!isSupabaseConfigured()) return { error: "Supabase not configured." };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("heartbeat_monitors")
    .select("id, application_id, name, slug, expected_interval_minutes, grace_minutes, last_ping_at, status, created_at")
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) return { error: "We couldn't load heartbeat monitors." };
  return { data: (data || []) as HeartbeatMonitorRecord[] };
}

export async function createHeartbeatMonitor(
  applicationId: string,
  input: { name: string; expectedIntervalMinutes: number; graceMinutes: number }
): Promise<{ data?: HeartbeatMonitorRecord; error?: string }> {
  if (!isSupabaseConfigured()) return { error: "Supabase not configured." };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const name = (input.name || "").trim();
  if (name.length < 2) return { error: "Please enter a monitor name (at least 2 characters)." };
  if (!Number.isFinite(input.expectedIntervalMinutes) || input.expectedIntervalMinutes < 1) {
    return { error: "Expected interval must be at least 1 minute." };
  }
  if (!Number.isFinite(input.graceMinutes) || input.graceMinutes < 0) {
    return { error: "Grace time must be 0 minutes or more." };
  }

  const { data: app } = await supabase
    .from("applications")
    .select("id")
    .eq("id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!app) return { error: "Application not found." };

  const slug = generateHeartbeatSlug();
  const { data, error } = await supabase
    .from("heartbeat_monitors")
    .insert({
      application_id: applicationId,
      user_id: user.id,
      name: name.slice(0, 80),
      slug,
      expected_interval_minutes: Math.round(input.expectedIntervalMinutes),
      grace_minutes: Math.round(input.graceMinutes),
      status: "waiting",
    })
    .select("id, application_id, name, slug, expected_interval_minutes, grace_minutes, last_ping_at, status, created_at")
    .single();

  if (error) return { error: "We couldn't create the heartbeat monitor. Please try again." };
  return { data: data as HeartbeatMonitorRecord };
}

export async function toggleHeartbeatPause(
  id: string,
  paused: boolean
): Promise<{ data?: HeartbeatMonitorRecord; error?: string }> {
  if (!isSupabaseConfigured()) return { error: "Supabase not configured." };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("heartbeat_monitors")
    .update({ status: paused ? "paused" : "waiting" })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id, application_id, name, slug, expected_interval_minutes, grace_minutes, last_ping_at, status, created_at")
    .single();

  if (error) return { error: "We couldn't update the monitor." };
  return { data: data as HeartbeatMonitorRecord };
}

export async function regenerateHeartbeatSlug(id: string): Promise<{
  data?: HeartbeatMonitorRecord;
  error?: string;
}> {
  if (!isSupabaseConfigured()) return { error: "Supabase not configured." };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("heartbeat_monitors")
    .update({ slug: generateHeartbeatSlug() })
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id, application_id, name, slug, expected_interval_minutes, grace_minutes, last_ping_at, status, created_at")
    .single();

  if (error) return { error: "We couldn't regenerate the link." };
  return { data: data as HeartbeatMonitorRecord };
}

export async function deleteHeartbeatMonitor(id: string): Promise<{ ok?: boolean; error?: string }> {
  if (!isSupabaseConfigured()) return { error: "Supabase not configured." };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Unauthorized" };

  const { error } = await supabase
    .from("heartbeat_monitors")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) return { error: "We couldn't delete the monitor." };
  return { ok: true };
}
