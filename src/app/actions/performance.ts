"use server";

import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export interface PerfOverview {
  views: number;
  lcp_p75: number | null;
  fcp_p75: number | null;
  ttfb_p75: number | null;
  load_p75: number | null;
  inp_p75: number | null;
  cls_p75: number | null;
}

export interface PerfPageRow extends PerfOverview {
  route: string;
}

export interface PerfApiRow {
  method: string;
  endpoint: string;
  calls: number;
  p75_ms: number | null;
  p95_ms: number | null;
  error_rate: number | null;
}

export interface PerfSummary {
  days: number;
  overview: PerfOverview;
  pages: PerfPageRow[];
  apis: PerfApiRow[];
}

type Result<T> = { success: true; data: T } | { success: false; error: string };

const num = (v: unknown): number | null => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));

/** p75 page speed and API timings for one app over the last N days (owner only, via RLS). */
export async function getPerformanceSummary(applicationId: string, days = 7): Promise<Result<PerfSummary>> {
  if (!isSupabaseConfigured()) return { success: false, error: "Supabase not configured." };
  const range = [1, 7, 30].includes(days) ? days : 7;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized." };

  const { data: app } = await supabase
    .from("applications")
    .select("id")
    .eq("id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!app) return { success: false, error: "Application not found." };

  const since = new Date(Date.now() - range * 86400000).toISOString();
  const args = { p_app_id: applicationId, p_since: since };
  const [ov, pages, apis] = await Promise.all([
    supabase.rpc("perf_app_overview", args),
    supabase.rpc("perf_page_summary", args),
    supabase.rpc("perf_api_summary", args),
  ]);
  if (ov.error || pages.error || apis.error) {
    return { success: false, error: "Could not load performance data. Has migration 25 been run?" };
  }

  const o = (Array.isArray(ov.data) ? ov.data[0] : ov.data) as Record<string, unknown> | undefined;
  const toOverview = (r: Record<string, unknown> | undefined): PerfOverview => ({
    views: Number(r?.views ?? 0),
    lcp_p75: num(r?.lcp_p75),
    fcp_p75: num(r?.fcp_p75),
    ttfb_p75: num(r?.ttfb_p75),
    load_p75: num(r?.load_p75),
    inp_p75: num(r?.inp_p75),
    cls_p75: num(r?.cls_p75),
  });

  return {
    success: true,
    data: {
      days: range,
      overview: toOverview(o),
      pages: ((pages.data as Record<string, unknown>[]) || []).map((r) => ({ route: String(r.route), ...toOverview(r) })),
      apis: ((apis.data as Record<string, unknown>[]) || []).map((r) => ({
        method: String(r.method),
        endpoint: String(r.endpoint),
        calls: Number(r.calls ?? 0),
        p75_ms: num(r.p75_ms),
        p95_ms: num(r.p95_ms),
        error_rate: num(r.error_rate),
      })),
    },
  };
}
