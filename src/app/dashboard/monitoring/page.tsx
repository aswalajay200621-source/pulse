"use client";

import { plainMessage } from "@/lib/plain-words";
import * as React from "react";
import Link from "next/link";
import {
  getMonitoringDashboardData,
  type MonitoringDashboardData,
} from "@/app/actions/monitoring";
import { splitMonitoringStats, type MonitoringStats, type MonitoringWindow } from "@/lib/monitoring/stats";
import { StatCard, StatGrid } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { ResponseChart, formatMs, formatTime } from "@/components/shared/response-chart";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Activity,
  Clock,
  CheckCircle2,
  Database,
  RefreshCw,
  Radio,
  ShieldAlert,
} from "lucide-react";

const uptimeText = (st: MonitoringStats | undefined) => (st?.uptimePercentage == null ? "No data" : `${st.uptimePercentage}%`);
const passedText = (st: MonitoringStats) => `${st.successfulChecks.toLocaleString()} of ${st.totalChecks.toLocaleString()} checks passed`;

export default function MonitoringPage() {
  const [activeWindow, setActiveWindow] = React.useState<MonitoringWindow>("24h");
  // null = nothing chosen yet: the first app is shown
  const [chosenAppId, setSelectedAppId] = React.useState<string | null>(null);
  const [data, setData] = React.useState<MonitoringDashboardData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadData = React.useCallback(async (win: MonitoringWindow) => {
    setLoading(true);
    setError(null);
    const res = await getMonitoringDashboardData(win);
    if (res.error) {
      setError("We couldn't load monitoring data. Please try refreshing.");
    } else if (res.data) {
      setData(res.data);
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    loadData(activeWindow);
  }, [activeWindow, loadData]);

  const applications = data?.applications ?? [];

  const selectedAppId = chosenAppId ?? applications[0]?.id ?? "all";
  const selectedApp =
    selectedAppId === "all"
      ? null
      : applications.find((a) => a.id === selectedAppId) ?? null;

  const activeChecks = React.useMemo(() => {
    if (!data) return [];
    if (selectedApp) {
      return data.checksByApp[selectedApp.id] ?? [];
    }
    return Object.values(data.checksByApp).flat();
  }, [data, selectedApp]);

  const { website, backend } = React.useMemo(() => splitMonitoringStats(activeChecks, activeWindow), [activeChecks, activeWindow]);
  const hasBackend = (selectedApp ? [selectedApp] : applications).some((a) => a.health_check_enabled);
  const lastApp = applications.find((a) => a.id === website.latestCheck?.application_id);
  // One line can only tell the story of one app
  const mixedApps = !selectedApp && applications.length > 1;

  const chartData = React.useMemo(() => {
    // Backend checks have no response time, so the chart is about the website only
    return activeChecks
      .filter((c) => c.source !== "backend" && (c.status === "down" || c.response_time != null))
      .sort((a, b) => new Date(a.checked_at).getTime() - new Date(b.checked_at).getTime())
      .map((c) => ({ at: c.checked_at, ms: c.status === "down" ? null : c.response_time }));
  }, [activeChecks]);
  const failedCount = chartData.filter((c) => c.ms == null).length;
  const hasTimes = failedCount < chartData.length;
  const isLong = activeWindow !== "24h";

  const filteredIncidents = React.useMemo(() => {
    const all = data?.incidents ?? [];
    if (!selectedApp) return all;
    return all.filter((i) => i.application_id === selectedApp.id);
  }, [data, selectedApp]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border/60 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Is everything working?
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Pulse checks your apps by itself every few minutes, day and night, and alerts you if anything goes down or slows down.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedAppId}
            onChange={(e) => setSelectedAppId(e.target.value)}
            className="h-8 rounded-md border border-border/70 bg-card px-2.5 text-xs text-foreground max-sm:h-9 max-sm:w-full"
          >
            <option value="all">{data ? `All Applications (${applications.length})` : "All Applications"}</option>
            {applications.map((app) => (
              <option key={app.id} value={app.id}>
                {app.name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-md border border-border/70 p-0.5 bg-card">
            {(["24h", "7d", "30d"] as const).map((win) => (
              <button
                key={win}
                onClick={() => setActiveWindow(win)}
                className={`rounded px-2.5 py-1 text-xs font-mono transition-colors ${activeWindow === win
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                  }`}
              >
                {win}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => loadData(activeWindow)}
            disabled={loading}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-500">
          {error}
        </div>
      )}

      {/* Nothing is known yet, so say nothing about the apps: "no outages" here would be a guess */}
      {!data ? (
        !error && (
          <div role="status" className="space-y-4">
            <p className="text-sm text-muted-foreground">Loading your checks…</p>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {[0, 1, 2, 3].map((n) => <div key={n} className="h-32 animate-pulse rounded-lg border border-border/60 bg-muted/20" />)}
            </div>
            <div className="h-72 animate-pulse rounded-lg border border-border/60 bg-muted/20" />
          </div>
        )
      ) : (
      <>

      {/* KPI Stats */}
      <StatGrid>
        <StatCard
          title={`Website online (${activeWindow})`}
          value={uptimeText(website)}
          subtitle={website.totalChecks ? passedText(website) : "Waiting for the first check"}
          icon={<Radio className="h-4 w-4 text-emerald-500" />}
        />
        <StatCard
          title={`Backend online (${activeWindow})`}
          value={backend.totalChecks || hasBackend ? uptimeText(backend) : "Not set up"}
          subtitle={
            backend.totalChecks
              ? passedText(backend)
              : hasBackend
                ? "Waiting for the first check"
                : "Add a health check on the app's page"
          }
          icon={<Database className="h-4 w-4" />}
        />
        <StatCard
          title="Average Response Time"
          value={website.avgResponseTime != null ? formatMs(website.avgResponseTime) : "—"}
          subtitle={
            website.minResponseTime != null && website.maxResponseTime != null
              ? `Fastest ${formatMs(website.minResponseTime)}, slowest ${formatMs(website.maxResponseTime)}. ${website.slowWarningsCount} slow (over ${formatMs(1500)})`
              : "No response times yet"
          }
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          title="Last Checked"
          value={website.latestCheck ? formatTime(website.latestCheck.checked_at) : "Never"}
          subtitle={
            website.latestCheck
              ? `${mixedApps && lastApp ? `${lastApp.name}: ` : ""}${website.latestCheck.status}${website.latestCheck.response_time != null ? `, ${formatMs(website.latestCheck.response_time)}` : ""}`
              : "The first check runs soon"
          }
          icon={<Activity className="h-4 w-4" />}
        />
      </StatGrid>

      {/* Response-time graph */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2 max-sm:flex-col max-sm:items-start max-sm:gap-1">
          <div>
            <CardTitle className="text-sm font-semibold">
              Response Time History ({activeWindow})
            </CardTitle>
            <CardDescription className="text-xs">
              {isLong ? "The line is the usual time, the shading reaches the slowest check. " : "How fast your website answers. Lower is faster. "}
              Point at the chart for exact values.
            </CardDescription>
          </div>
          <span className="text-xs font-mono text-muted-foreground">
            Slow threshold: {formatMs(1500)}
          </span>
        </CardHeader>
        <CardContent>
          {mixedApps ? (
            <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border/70 p-4 text-xs text-muted-foreground">
              <p>Pick one app to see its response times.</p>
              <div className="flex flex-wrap justify-center gap-2">
                {applications.map((a) => (
                  <Button key={a.id} size="sm" variant="outline" onClick={() => setSelectedAppId(a.id)}>{a.name}</Button>
                ))}
              </div>
            </div>
          ) : hasTimes ? (
            <div className={loading ? "pt-3 opacity-50 transition-opacity" : "pt-3 transition-opacity"}>
              <ResponseChart points={chartData} />
              <p className="mt-4 text-xs text-muted-foreground">
                {chartData.length.toLocaleString()} website checks since {new Date(chartData[0].at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.{" "}
                {failedCount ? `${failedCount.toLocaleString()} failed, marked in red.` : "None failed."} Backend checks aren&apos;t in this chart.
              </p>
            </div>
          ) : chartData.length > 0 ? (
            <div className="flex h-[220px] items-center justify-center rounded-md border border-dashed border-border/70 text-xs text-muted-foreground">
              All {chartData.length.toLocaleString()} website checks failed in this window, so there are no response times to show.
            </div>
          ) : (
            <div className="flex h-[220px] items-center justify-center rounded-md border border-dashed border-border/70 text-xs text-muted-foreground">
              No checks in this period yet.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Application Status Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">Monitored Applications</CardTitle>
          <CardDescription className="text-xs">
            Current status, response speed, and {activeWindow} time online for each app
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {applications.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              No apps yet.{" "}
              <Link href="/dashboard/applications" className="text-primary underline">
                Add an application
              </Link>{" "}
              to start monitoring.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm max-sm:block">
                <thead className="border-y border-border/70 bg-muted/40 font-mono text-[11px] uppercase text-muted-foreground max-sm:hidden">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Application</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Speed</th>
                    <th className="py-2.5 px-4 font-medium">Time online ({activeWindow})</th>
                    <th className="py-2.5 px-4 font-medium text-right">Last Checked</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60 font-mono max-sm:block max-sm:border-t max-sm:border-border/60">
                  {applications.map((app) => {
                    const st = data?.statsByApp[app.id];
                    const latest = st?.website.latestCheck;
                    const backendCheck = st?.backend.latestCheck;
                    return (
                      <tr key={app.id} className="hover:bg-muted/30 transition-colors max-sm:grid max-sm:grid-cols-3 max-sm:gap-x-3 max-sm:gap-y-3 max-sm:px-5 max-sm:py-4">
                        <td className="py-3 px-4 font-sans font-medium text-foreground max-sm:col-span-3 max-sm:min-w-0 max-sm:break-words max-sm:p-0">
                          <Link
                            href={`/dashboard/applications/${app.id}`}
                            className="hover:underline"
                          >
                            {app.name}
                          </Link>
                          <div className="text-[11px] text-muted-foreground font-mono">
                            {app.url}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-sans space-y-1 max-sm:col-span-3 max-sm:p-0">
                          {latest ? (
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] text-muted-foreground">Website:</span>
                                <StatusBadge status={latest.status} />
                              </div>
                              {app.health_check_enabled && (
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[11px] text-muted-foreground">Backend &amp; database:</span>
                                  {backendCheck ? (
                                    <StatusBadge status={backendCheck.status} />
                                  ) : (
                                    <span className="text-[11px] text-muted-foreground">Not checked yet</span>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">Pending</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs max-sm:p-0">
                          <span className="mb-0.5 block font-sans text-[11px] text-muted-foreground sm:hidden">Speed</span>
                          {latest?.response_time !== null && latest?.response_time !== undefined
                            ? `${latest.response_time} ms`
                            : "—"}
                        </td>
                        <td className="py-3 px-4 text-xs max-sm:p-0">
                          <span className="mb-0.5 block font-sans text-[11px] text-muted-foreground sm:hidden">Time online</span>
                          <div>{app.health_check_enabled && <span className="font-sans text-muted-foreground">Website </span>}{uptimeText(st?.website)}</div>
                          {app.health_check_enabled && (
                            <div className="mt-1"><span className="font-sans text-muted-foreground">Backend </span>{uptimeText(st?.backend)}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-muted-foreground max-sm:p-0 max-sm:text-left max-sm:text-foreground">
                          <span className="mb-0.5 block font-sans text-[11px] text-muted-foreground sm:hidden">Last checked</span>
                          {latest
                            ? new Date(latest.checked_at).toLocaleString()
                            : "Not checked yet"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Incidents & Recovery History */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">
            Past outages
          </CardTitle>
          <CardDescription className="text-xs">
            Pulse says an app is down when two checks in a row fail. The outage closes by itself when the app works again.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {filteredIncidents.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              No outages. Your apps have been working.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredIncidents.map((inc) => {
                const appName =
                  applications.find((a) => a.id === inc.application_id)?.name ?? "Application";
                const startMs = new Date(inc.started_at).getTime();
                const endMs = inc.resolved_at ? new Date(inc.resolved_at).getTime() : Date.now();
                const totalMins = Math.max(1, Math.round((endMs - startMs) / 60000));
                const hrs = Math.floor(totalMins / 60);
                const mins = totalMins % 60;
                const durationLabel =
                  hrs > 0
                    ? `${hrs} hour${hrs > 1 ? "s" : ""}${mins > 0 ? ` ${mins} minute${mins > 1 ? "s" : ""}` : ""}`
                    : `${totalMins} minute${totalMins > 1 ? "s" : ""}`;
                return (
                  <div
                    key={inc.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-border/70 p-3 text-xs"
                  >
                    <div className="flex items-start gap-2.5 max-sm:grid max-sm:grid-cols-[auto_1fr] max-sm:gap-y-1">
                      <ShieldAlert
                        className={`h-4 w-4 mt-0.5 ${inc.status === "open" ? "text-red-500" : "text-emerald-500"
                          }`}
                      />
                      <div>
                        <div className="font-medium text-foreground">
                          {appName} — {inc.status === "open" ? "Down right now" : `Down for ${durationLabel}`}
                        </div>
                        <div className="text-muted-foreground">
                          Started failing at {new Date(inc.started_at).toLocaleString()}, confirmed at {new Date(inc.created_at || inc.started_at).toLocaleString()}
                          {inc.resolved_at && ` · Working again: ${new Date(inc.resolved_at).toLocaleString()}`}
                        </div>
                      </div>
                      <div className="max-sm:col-start-2">
                        <div className="font-medium text-foreground max-sm:hidden">
                          {appName} —{" "}
                          <span
                            className={
                              inc.status === "open" ? "text-red-500" : "text-emerald-500"
                            }
                          >
                            {inc.status === "open" ? "Down right now" : "Working again"}
                          </span>
                        </div>
                        <div className="text-muted-foreground mt-0.5">
                          {inc.last_error ? plainMessage(inc.last_error) : "The checks failed"}
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-muted-foreground max-sm:hidden">
                      <div>Started: {new Date(inc.started_at).toLocaleString()}</div>
                      {inc.resolved_at && (
                        <div>Working again: {new Date(inc.resolved_at).toLocaleString()}</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      </>
      )}
    </div>
  );
}
