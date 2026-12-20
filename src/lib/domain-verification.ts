import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Domain ownership lives in `domain_verifications` (written by Deep Scan verification),
 * valid for 30 days. There is no `applications.domain_verified_at` column.
 *
 * Returns appId -> verified_at for apps whose verification is current.
 */
export async function getVerifiedAt(
  supabase: SupabaseClient,
  applicationIds: string[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (applicationIds.length === 0) return result;

  const { data } = await supabase
    .from("domain_verifications")
    .select("application_id, verified_at, expires_at")
    .in("application_id", applicationIds)
    .not("verified_at", "is", null);

  const now = Date.now();
  for (const row of (data || []) as Array<{ application_id: string; verified_at: string; expires_at: string | null }>) {
    if (row.expires_at && new Date(row.expires_at).getTime() > now) {
      result.set(row.application_id, row.verified_at);
    }
  }
  return result;
}
