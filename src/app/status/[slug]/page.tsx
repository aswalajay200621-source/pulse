import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { calculateMonitoringStats, mergeAppMonitoringData } from "@/lib/monitoring/stats";
import { fetchAllChecksSince } from "@/lib/monitoring/fetch-checks";
import {
  buildPublicStatusPayload,
  type PublicDailyBar,
  type PublicOverallStatus,
} from "@/lib/status-page";
import { windowState } from "@/lib/monitoring/maintenance";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import type { MonitoringCheckRecord } from "@/lib/supabase/types";

export const revalidate = 60;

async function getPublicStatusData(slug: string) {
  if (!slug || slug.length < 10) return null;

  const supabaseAdmin = createAdminClient();
  const { data: page } = await supabaseAdmin
    .from("status_pages")
    .select("application_id, user_id, is_public, title, allow_indexing, applications(user_id)")
    .eq("slug", slug)
    .maybeSingle();

  if (!page || !page.is_public) return null;
  // The page must belong to the app's real owner
  const owner = (page.applications as unknown as { user_id: string } | null)?.user_id;
  if (owner !== page.user_id) return null;

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const [{ websiteChecks, healthChecks }, incidentsRes, hcIncidentsRes, maintenanceRes] = await Promise.all([
    fetchAllChecksSince(
      supabaseAdmin,
      [page.application_id],
      thirtyDaysAgo,
      "status, checked_at",
      "status, checked_at"
    ),
    supabaseAdmin
      .from("monitoring_incidents")
      .select("started_at, resolved_at")
      .eq("application_id", page.application_id)
      .order("started_at", { ascending: false })
      .limit(10),
    supabaseAdmin
      .from("health_check_incidents")
      .select("started_at, resolved_at")
      .eq("application_id", page.application_id)
      .order("started_at", { ascending: false })
      .limit(10),
    // Running now, or starting within 7 days
    supabaseAdmin
      .from("maintenance_windows")
      .select("title, starts_at, ends_at")
      .eq("application_id", page.application_id)
      .eq("user_id", page.user_id)
      .gt("ends_at", new Date().toISOString())
      .lte("starts_at", new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString())
      .order("starts_at", { ascending: true })
      .limit(5),
  ]);

  const { checks, incidents: mergedIncidents, overallStatus } = mergeAppMonitoringData(
    websiteChecks,
    healthChecks,
    incidentsRes.data || [],
    hcIncidentsRes.data || []
  );
  const stats24h = calculateMonitoringStats(checks, "24h");
  const stats7d = calculateMonitoringStats(checks, "7d");
  const stats30d = calculateMonitoringStats(checks, "30d");

  // Build 30-day daily bars
  const dailyBars: PublicDailyBar[] = [];
  for (let d = 29; d >= 0; d--) {
    const dayDate = new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const dayChecks = checks.filter((c) => c.checked_at.startsWith(dayDate));
    let status: PublicDailyBar["status"] = "no_data";
    if (dayChecks.length > 0) {
      if (dayChecks.some((c) => c.status === "down")) status = "down";
      else if (dayChecks.some((c) => c.status === "degraded")) status = "degraded";
      else status = "operational";
    }
    dailyBars.push({ date: dayDate, status });
  }

  const incidents = mergedIncidents.slice(0, 10).map((inc) => {
    const startMs = new Date(inc.started_at).getTime();
    const endMs = inc.resolved_at ? new Date(inc.resolved_at).getTime() : null;
    return {
      startedAt: inc.started_at,
      resolvedAt: inc.resolved_at,
      durationMinutes: endMs ? Math.max(1, Math.round((endMs - startMs) / 60000)) : null,
    };
  });

  return {
    allowIndexing: Boolean(page.allow_indexing),
    maintenance: maintenanceRes.data || [],
    payload: buildPublicStatusPayload({
      displayTitle: page.title,
      overallStatus,
      uptime24h: stats24h.uptimePercentage,
      uptime7d: stats7d.uptimePercentage,
      uptime30d: stats30d.uptimePercentage,
      dailyBars,
      incidents,
    }),
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const res = await getPublicStatusData(slug);
  if (!res) {
    return { title: "Not Found", robots: { index: false, follow: false } };
  }
  return {
    title: `${res.payload.displayTitle} — Status`,
    robots: res.allowIndexing ? { index: true, follow: true } : { index: false, follow: false },
  };
}

export default async function PublicStatusPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const hdrs = await headers();
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await checkPublicRateLimit("status", ip, 60, 60_000))) {
    notFound();
  }

  const { slug } = await params;
  const res = await getPublicStatusData(slug);
  if (!res) notFound();

  const { payload, maintenance } = res;
  const underMaintenance = maintenance.some((w) => windowState(w) === "active");
  const utc = (iso: string) =>
    new Date(iso).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
  const statusBanner = underMaintenance
    ? "bg-blue-500/10 border-blue-500/30 text-blue-700 dark:text-blue-300"
    : payload.overallStatus === "operational"
      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
      : payload.overallStatus === "degraded"
      ? "bg-yellow-500/10 border-yellow-500/30 text-yellow-600 dark:text-yellow-400"
      : "bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-400";

  const statusText = underMaintenance
    ? "Scheduled Maintenance in Progress"
    : payload.overallStatus === "operational"
      ? "All Systems Operational"
      : payload.overallStatus === "degraded"
      ? "Partial Outage"
      : "Major Outage";

  return (
    <div className="min-h-screen bg-background text-foreground py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between border-b border-border/60 pb-4">
          <h1 className="text-2xl font-bold tracking-tight">{payload.displayTitle}</h1>
          <span className="text-xs text-muted-foreground font-mono">Powered by Pulse</span>
        </div>

        <div className={`rounded-xl border p-4 font-semibold text-sm ${statusBanner}`}>
          {statusText}
        </div>

        {maintenance.length > 0 && (
          <div className="rounded-xl border border-border/60 bg-card p-4 space-y-2">
            <p className="text-xs font-semibold">Scheduled Maintenance</p>
            {maintenance.map((w) => (
              <div key={w.starts_at + w.title} className="flex flex-wrap justify-between gap-2 text-xs">
                <span className="min-w-0 break-words">{w.title}</span>
                <span className="text-muted-foreground">
                  {utc(w.starts_at)} to {utc(w.ends_at)} UTC
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-3 gap-3">
          {[
            { label: "Online, last 24 hours", val: payload.uptime24h },
            { label: "Online, last 7 days", val: payload.uptime7d },
            { label: "Online, last 30 days", val: payload.uptime30d },
          ].map((u) => (
            <div key={u.label} className="rounded-lg border border-border/60 bg-card p-3 text-center">
              <p className="text-[11px] text-muted-foreground">{u.label}</p>
              <p className="text-lg font-bold font-mono mt-1">
                {u.val !== null ? `${u.val}%` : "—"}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-border/60 bg-card p-4 space-y-2">
          <p className="text-xs font-semibold">Last 30 days, day by day</p>
          <div className="flex items-center gap-1">
            {payload.dailyBars.map((bar) => (
              <div
                key={bar.date}
                title={`${bar.date}: ${bar.status}`}
                className={`h-6 flex-1 rounded-sm ${
                  bar.status === "operational"
                    ? "bg-emerald-500"
                    : bar.status === "degraded"
                    ? "bg-yellow-500"
                    : bar.status === "down"
                    ? "bg-red-500"
                    : "bg-muted"
                }`}
              />
            ))}
          </div>
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>30 days ago</span>
            <span>Today</span>
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card p-4 space-y-3">
          <p className="text-xs font-semibold">Past outages</p>
          {payload.incidents.length === 0 ? (
            <p className="text-xs text-muted-foreground">No outages in the last 30 days.</p>
          ) : (
            <div className="space-y-2">
              {payload.incidents.map((inc, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs border-b border-border/40 pb-2 last:border-0 last:pb-0">
                  <span>{new Date(inc.startedAt).toLocaleString("en-US", { timeZone: "UTC", timeZoneName: "short" })}</span>
                  <span className="font-mono text-muted-foreground">
                    {inc.resolvedAt ? `Fixed after ${inc.durationMinutes ?? 1} min` : "Still down"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
