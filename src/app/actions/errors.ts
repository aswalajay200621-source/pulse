"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import crypto from "node:crypto";

export interface ActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface IngestKeyRecord {
  id: string;
  application_id: string;
  key_prefix: string;
  allowed_origins: string[];
  created_at: string;
  revoked_at: string | null;
  kind: "ingest" | "upload";
}

export type IngestKeyKind = "ingest" | "upload";

const MAX_ACTIVE_KEYS = 10;

/** pk_ = public ingest key (browser-safe). pu_ = secret source map upload key. */
function generateRawKey(kind: IngestKeyKind): string {
  return (kind === "upload" ? "pu_" : "pk_") + crypto.randomBytes(24).toString("hex");
}

function hashKey(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/** Create a new ingest key for an application. Returns the full raw key once — never again. */
export async function createIngestKey(input: {
  applicationId: string;
  allowedOrigins?: string[];
  kind?: IngestKeyKind;
}): Promise<ActionResult<{ record: IngestKeyRecord; rawKey: string }>> {
  if (!isSupabaseConfigured()) {
    return { success: false, error: "Supabase not configured." };
  }

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized." };

  // Verify ownership
  const { data: app, error: appError } = await supabase
    .from("applications")
    .select("id")
    .eq("id", input.applicationId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (appError || !app) return { success: false, error: "Application not found." };

  const kind: IngestKeyKind = input.kind === "upload" ? "upload" : "ingest";
  const { count: active } = await supabase
    .from("ingest_keys")
    .select("id", { count: "exact", head: true })
    .eq("application_id", input.applicationId)
    .eq("kind", kind)
    .is("revoked_at", null);
  if ((active ?? 0) >= MAX_ACTIVE_KEYS) {
    return { success: false, error: `An app can have ${MAX_ACTIVE_KEYS} keys. Turn off one you don't use first.` };
  }
  const rawKey = generateRawKey(kind);
  const keyHash = hashKey(rawKey);
  const keyPrefix = rawKey.slice(0, 6);
  const allowedOrigins = (input.allowedOrigins || []).filter(Boolean).map((o) => String(o).trim().toLowerCase().slice(0, 200)).slice(0, 20);

  const supabaseAdmin = createAdminClient();
  const { data: record, error: insertError } = await supabaseAdmin
    .from("ingest_keys")
    .insert({
      application_id: input.applicationId,
      user_id: user.id,
      key_hash: keyHash,
      key_prefix: keyPrefix,
      allowed_origins: allowedOrigins,
      kind,
      // pk_ keys are browser-public, so keep them readable for the setup snippet.
      // pu_ upload keys are secret: hash only.
      public_key: kind === "ingest" ? rawKey : null,
    })
    .select("id, application_id, key_prefix, allowed_origins, created_at, revoked_at, kind")
    .single();

  if (insertError || !record) {
    return { success: false, error: insertError?.message || "Failed to create key." };
  }

  return { success: true, data: { record, rawKey } };
}

/** List non-revoked ingest keys for an application */
export async function listIngestKeys(
  applicationId: string,
  kind: IngestKeyKind = "ingest"
): Promise<ActionResult<IngestKeyRecord[]>> {
  if (!isSupabaseConfigured()) return { success: false, error: "Not configured.", data: [] };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized.", data: [] };

  const { data, error } = await supabase
    .from("ingest_keys")
    .select("id, application_id, key_prefix, allowed_origins, created_at, revoked_at, kind")
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .eq("kind", kind)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });

  if (error) return { success: false, error: error.message, data: [] };
  return { success: true, data: data || [] };
}

/** Revoke an ingest key */
export async function revokeIngestKey(keyId: string): Promise<ActionResult> {
  if (!isSupabaseConfigured()) return { success: false, error: "Not configured." };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized." };

  const { error } = await supabase
    .from("ingest_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", keyId)
    .eq("user_id", user.id);

  if (error) return { success: false, error: error.message };
  return { success: true };
}

/** List error groups for an application */
export async function getErrorGroups(applicationId: string): Promise<ActionResult<ErrorGroupRecord[]>> {
  if (!isSupabaseConfigured()) return { success: false, error: "Not configured.", data: [] };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized.", data: [] };

  const { data, error } = await supabase
    .from("error_groups")
    .select("id, application_id, fingerprint, title, first_seen, last_seen, count_total, count_24h, status, last_route, severity")
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .order("last_seen", { ascending: false })
    .limit(100);

  if (error) return { success: false, error: error.message, data: [] };

  // The stored count_24h is only refreshed on ingest, so recompute the rolling 24h window
  // here; groups not seen in the last 24h are 0.
  const dayAgoMs = Date.now() - 24 * 60 * 60 * 1000;
  const dayAgo = new Date(dayAgoMs).toISOString();
  const groups = await Promise.all(
    (data || []).map(async (g) => {
      if (new Date(g.last_seen).getTime() < dayAgoMs) return { ...g, count_24h: 0 };
      const { count } = await supabase
        .from("error_events")
        .select("id", { count: "exact", head: true })
        .eq("group_id", g.id)
        .gte("occurred_at", dayAgo);
      return { ...g, count_24h: count ?? g.count_24h };
    })
  );
  return { success: true, data: groups };
}

export interface ErrorGroupRecord {
  id: string;
  application_id: string;
  fingerprint: string;
  title: string;
  first_seen: string;
  last_seen: string;
  count_total: number;
  count_24h: number;
  status: "open" | "resolved" | "ignored";
  last_route: string | null;
  severity: "critical" | "high" | "medium" | "low";
}

export interface ErrorEventRecord {
  id: string;
  group_id: string;
  occurred_at: string;
  route: string | null;
  user_agent_family: string | null;
  release: string | null;
  stack_excerpt: string | null;
  environment: string | null;
  breadcrumbs: Array<{ t: number | null; type: string; message: string; level: string }> | null;
  symbolicated: boolean;
  raw_stack_excerpt: string | null;
}

/** List recent events for an error group */
export async function getErrorEvents(groupId: string): Promise<ActionResult<ErrorEventRecord[]>> {
  if (!isSupabaseConfigured()) return { success: false, error: "Not configured.", data: [] };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized.", data: [] };

  // Verify ownership via the group's user_id
  const { data: group } = await supabase
    .from("error_groups")
    .select("id")
    .eq("id", groupId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!group) return { success: false, error: "Not found.", data: [] };

  const { data, error } = await supabase
    .from("error_events")
    .select("id, group_id, occurred_at, route, user_agent_family, release, stack_excerpt, environment, breadcrumbs, symbolicated, raw_stack_excerpt")
    .eq("group_id", groupId)
    .order("occurred_at", { ascending: false })
    .limit(20);

  if (error) return { success: false, error: error.message, data: [] };
  return { success: true, data: data || [] };
}

/** Update error group status */
export async function updateErrorGroupStatus(
  groupId: string,
  status: "open" | "resolved" | "ignored"
): Promise<ActionResult> {
  if (!isSupabaseConfigured()) return { success: false, error: "Not configured." };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized." };

  if (!["open", "resolved", "ignored"].includes(status)) return { success: false, error: "Unknown choice." };
  const { error } = await supabase
    .from("error_groups")
    .update({ status })
    .eq("id", groupId)
    .eq("user_id", user.id);

  if (error) return { success: false, error: error.message };
  return { success: true };
}

/** Get open error count for an application */
export async function getOpenErrorCount(applicationId: string): Promise<number> {
  if (!isSupabaseConfigured()) return 0;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return 0;

  const { count } = await supabase
    .from("error_groups")
    .select("*", { count: "exact", head: true })
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .eq("status", "open");

  return count || 0;
}

export interface SourceMapRelease {
  release: string;
  files: number;
  bytes: number;
  lastUploaded: string;
}

/** Uploaded source maps for an app, grouped by release (newest first). */
export async function listSourceMapReleases(applicationId: string): Promise<ActionResult<SourceMapRelease[]>> {
  if (!isSupabaseConfigured()) return { success: false, error: "Not configured.", data: [] };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized.", data: [] };

  const { data, error } = await supabase
    .from("source_maps")
    .select("release, size_bytes, uploaded_at")
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .order("uploaded_at", { ascending: false })
    .limit(1000);

  if (error) return { success: false, error: error.message, data: [] };

  const byRelease = new Map<string, SourceMapRelease>();
  for (const row of (data || []) as Array<{ release: string; size_bytes: number; uploaded_at: string }>) {
    const r = byRelease.get(row.release) || { release: row.release, files: 0, bytes: 0, lastUploaded: row.uploaded_at };
    r.files += 1;
    r.bytes += row.size_bytes;
    if (row.uploaded_at > r.lastUploaded) r.lastUploaded = row.uploaded_at;
    byRelease.set(row.release, r);
  }
  return { success: true, data: [...byRelease.values()] };
}

/** Delete every source map uploaded for one release of an app. */
export async function deleteSourceMapRelease(applicationId: string, release: string): Promise<ActionResult> {
  if (!isSupabaseConfigured()) return { success: false, error: "Not configured." };

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { success: false, error: "Unauthorized." };

  const { error } = await supabase
    .from("source_maps")
    .delete()
    .eq("application_id", applicationId)
    .eq("user_id", user.id)
    .eq("release", release);

  if (error) return { success: false, error: error.message };
  return { success: true };
}
