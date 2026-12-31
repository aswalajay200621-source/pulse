import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { closeStuckDeepScans, deepScanApp } from "@/lib/security/deep-scan/save";
import { limiter } from "@/lib/monitoring/run-checks";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function verifyCronSecret(authHeader: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !authHeader || !authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  if (token.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(secret));
}

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  const supabase = createAdminClient();
  await closeStuckDeepScans(supabase);
  const { data: apps, error } = await supabase
    .from("applications")
    .select("id, user_id, name, url")
    .eq("weekly_deep_scan_enabled", true)
    .limit(1000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Scans of different sites run side by side. Ones that don't fit are done by the next call.
  const few = limiter(10);
  const results = await Promise.all((apps || []).map((app) => few(async () => ({ appId: app.id, status: await scanIfDue(supabase, app, startedAt) }))));
  return NextResponse.json({ success: true, results });
}

async function scanIfDue(
  supabase: ReturnType<typeof createAdminClient>,
  app: { id: string; user_id: string; name: string; url: string },
  startedAt: number
): Promise<string> {
  if (Date.now() - startedAt > 5_000) return "left_for_next_run"; // one scan can take most of the minute
  const [{ data: ver }, { data: consent }, { count: recent }] = await Promise.all([
    supabase.from("domain_verifications").select("verified_at, expires_at").eq("application_id", app.id).eq("user_id", app.user_id).maybeSingle(),
    supabase.from("scan_consents").select("id").eq("application_id", app.id).eq("user_id", app.user_id).maybeSingle(),
    supabase
      .from("deep_scans")
      .select("id", { count: "exact", head: true })
      .eq("application_id", app.id)
      .in("status", ["running", "completed"])
      .gte("started_at", new Date(Date.now() - 6.5 * 86_400_000).toISOString()),
  ]);
  if (!ver?.verified_at || !ver.expires_at || new Date(ver.expires_at) < new Date()) return "skipped_unverified";
  if (!consent) return "skipped_no_consent";
  if (recent) return "not_due";
  return (await deepScanApp(supabase, app)).error ? "failed" : "completed";
}
