"use client";

import { plainMessage, severityLabel } from "@/lib/plain-words";
import * as React from "react";
import Link from "next/link";
import { ArrowRight, RefreshCw, X } from "lucide-react";
import type { AppMapData } from "@/app/actions/app-map";
import { markAlertRead } from "@/app/actions/alerts";
import { triggerManualScan } from "@/app/actions/security";
import { timeAgo } from "@/components/bounties/shared";
import { CodeHealthCard } from "@/components/code-health/code-health-card";
import { ErrorReportingTab } from "@/components/code-health/error-reporting-tab";
import { FlowCheckSection } from "@/components/code-health/flow-check-section";
import { HealthCheckTab } from "@/components/code-health/health-check-tab";
import { HealthScoreCard } from "@/components/code-health/health-score-card";
import { HeartbeatTab } from "@/components/code-health/heartbeat-tab";
import { MaintenanceTab } from "@/components/code-health/maintenance-tab";
import { PerformanceTab } from "@/components/code-health/performance-tab";
import { ProtectionLevelsView } from "@/components/code-health/protection-levels-view";
import { StatusPageTab } from "@/components/code-health/status-page-tab";
import { DeepScanTab } from "@/components/security/deep-scan-tab";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { STATE_TEXT, type PanelId } from "./app-map";
import { ResponseChart, formatMs, formatTime } from "@/components/shared/response-chart";

const SEVERITY: Record<string, string> = {
  critical: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  high: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  medium: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  low: "bg-muted text-muted-foreground",
};

function Severity({ level }: { level: string }) {
  return <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ", SEVERITY[level] ?? SEVERITY.low)}>{severityLabel(level)}</span>;
}

function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-xs font-medium text-foreground underline-offset-4 hover:underline">
      {children} <ArrowRight className="h-3 w-3" />
    </Link>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-border/60 bg-card p-4 text-sm text-muted-foreground">{children}</p>;
}

function Stat({ label, value, note, bad }: { label: string; value: string; note: string; bad?: boolean }) {
  return (
    <div className="rounded-lg border border-border/60 bg-card p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 text-2xl font-semibold tracking-tight", bad ? "text-rose-600 dark:text-rose-400" : "text-foreground")}>{value}</dd>
      <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>
    </div>
  );
}

function MonitoringPanel({ data }: { data: AppMapData }) {
  const checks = data.responseTimes;
  const ok = checks.filter((r) => r.ms != null) as { at: string; ms: number }[];
  const failed = checks.length - ok.length;
  const history = <MoreLink href="/dashboard/monitoring">7 and 30 day history, and past outages</MoreLink>;
  if (!checks.length) return <div className="space-y-4"><Empty>No checks in the last 24 hours.</Empty>{history}</div>;

  const sorted = ok.map((r) => r.ms).sort((a, b) => a - b);
  // The middle value: a few slow checks don't change what visitors usually get
  const usual = sorted[Math.floor(sorted.length / 2)];
  const slowest = ok.length ? ok.reduce((a, b) => (b.ms > a.ms ? b : a)) : null;
  const last = checks[checks.length - 1];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Last 24 hours. Latest check at {formatTime(last.at)}: <span className={cn("font-medium", last.ms == null ? "text-rose-600 dark:text-rose-400" : "text-foreground")}>{last.ms == null ? "failed" : `answered in ${formatMs(last.ms)}`}</span>
      </p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Time online" value={`${Number(((ok.length / checks.length) * 100).toFixed(2))}%`} note={`${ok.length} of ${checks.length} checks passed`} />
        <Stat label="Failed checks" value={String(failed)} note={failed ? (slowest ? "Red marks on the chart" : "Your site never answered") : "Every check got an answer"} bad={failed > 0} />
        <Stat label="Usual response" value={slowest ? formatMs(usual) : "None"} note={slowest ? "Half of checks were this fast or faster" : "No check got an answer"} />
        <Stat label="Slowest response" value={slowest ? formatMs(slowest.ms) : "None"} note={slowest ? `At ${formatTime(slowest.at)}` : "No check got an answer"} />
      </dl>
      {slowest && (
        <section aria-labelledby="response-title" className="rounded-lg border border-border/60 bg-card p-4">
          <h3 id="response-title" className="text-sm font-semibold text-foreground">Response time</h3>
          <p className="mb-5 mt-0.5 text-xs text-muted-foreground">Lower is faster. Point at the chart to see any check.</p>
          <ResponseChart points={checks} />
        </section>
      )}
      <details className="rounded-lg border border-border/60 bg-card">
        <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Every check ({checks.length})</summary>
        <div className="max-h-80 overflow-y-auto border-t border-border/60">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
              <tr><th className="px-4 py-2 font-medium">Time</th><th className="px-4 py-2 font-medium">Result</th><th className="px-4 py-2 text-right font-medium">Response</th></tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {[...checks].reverse().map((c) => (
                <tr key={c.at}>
                  <td className="px-4 py-2 text-muted-foreground">{new Date(c.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</td>
                  <td className={cn("px-4 py-2", c.ms == null ? "font-medium text-rose-600 dark:text-rose-400" : "text-foreground")}>{c.ms == null ? "Failed" : "Answered"}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-foreground">{c.ms == null ? "No answer" : formatMs(c.ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {history}
    </div>
  );
}

function AlertsPanel({ data, onChanged }: { data: AppMapData; onChanged: () => void }) {
  const [read, setRead] = React.useState<Set<string>>(new Set());
  if (!data.alerts.length) return <Empty>No alerts for this app. If something breaks, it shows up here.</Empty>;
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-border/60 rounded-lg border border-border/60 bg-card">
        {data.alerts.map((a) => {
          const isRead = a.is_read || read.has(a.id);
          return (
            <li key={a.id} className={cn("flex items-start gap-3 p-3", isRead && "opacity-60")}>
              <Severity level={a.severity} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{plainMessage(a.title)}</p>
                <p className="mt-0.5 break-words text-xs text-muted-foreground">{plainMessage(a.description || "")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{timeAgo(a.created_at)}</p>
              </div>
              {!isRead && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const res = await markAlertRead(a.id, true);
                    if (!res.ok) return;
                    setRead((prev) => new Set(prev).add(a.id));
                    onChanged();
                  }}
                >
                  Mark read
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <MoreLink href="/dashboard/alerts">All alerts</MoreLink>
    </div>
  );
}

function SecurityPanel({ data, onChanged }: { data: AppMapData; onChanged: () => void }) {
  const [running, setRunning] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const scan = async () => {
    setRunning(true);
    setMessage(null);
    const res = await triggerManualScan(data.app.id);
    setMessage(res.error || "Scan finished.");
    setRunning(false);
    onChanged();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={scan} disabled={running} className="gap-1.5">
          <RefreshCw className={cn("h-3.5 w-3.5", running && "animate-spin")} /> {running ? "Scanning..." : "Run scan"}
        </Button>
        <p role="status" className="text-xs text-muted-foreground">{message || (data.lastScanAt && `Last scan ${timeAgo(data.lastScanAt)}`)}</p>
      </div>
      {data.findings.length ? (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/60 bg-card">
          {data.findings.slice(0, 30).map((f) => (
            <li key={f.id} className="flex items-start gap-3 p-3">
              <Severity level={f.severity} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{f.title}</p>
                {f.affected_resource && <p className="mt-0.5 break-all text-xs text-muted-foreground">{f.affected_resource}</p>}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No open issues.</Empty>
      )}
      <MoreLink href="/dashboard/security">How to fix each issue</MoreLink>
    </div>
  );
}

function ExpiryPanel({ data }: { data: AppMapData }) {
  return (
    <div className="space-y-4">
      {data.expiries.length ? (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/60 bg-card">
          {data.expiries.map((e, i) => (
            <li key={i} className="flex items-center justify-between gap-4 p-3 text-sm">
              <span className="min-w-0 truncate font-medium text-foreground">{e.category === "ssl_certificate" ? "Security certificate" : e.category === "domain" ? "Domain" : e.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {e.days_remaining == null ? "Date unknown" : e.days_remaining < 0 ? "Expired" : `${e.days_remaining} days left`}
                {e.expiry_date && `, ${new Date(e.expiry_date).toLocaleDateString()}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No dates yet. Run a check on the Expiry page to see when your security certificate and web address run out.</Empty>
      )}
      <MoreLink href="/dashboard/expiry">Check now and add reminders</MoreLink>
    </div>
  );
}

function PanelBody({ id, data, onChanged }: { id: PanelId; data: AppMapData; onChanged: () => void }) {
  const { app } = data;
  switch (id) {
    case "score": return <HealthScoreCard applicationId={app.id} />;
    case "monitoring": return <MonitoringPanel data={data} />;
    case "health-check": return <HealthCheckTab applicationId={app.id} applicationUrl={app.url} initialPath={app.health_check_path} initialEnabled={app.health_check_enabled} />;
    case "errors": return <ErrorReportingTab applicationId={app.id} applicationUrl={app.url} />;
    case "performance": return <PerformanceTab applicationId={app.id} />;
    case "heartbeat": return <HeartbeatTab applicationId={app.id} />;
    case "login-check": return <FlowCheckSection applicationId={app.id} domainVerified={data.domainVerified} onChanged={onChanged} />;
    case "maintenance": return <MaintenanceTab applicationId={app.id} />;
    case "alerts": return <AlertsPanel data={data} onChanged={onChanged} />;
    case "security": return <SecurityPanel data={data} onChanged={onChanged} />;
    case "deep-scan": return <DeepScanTab applicationId={app.id} applicationName={app.name} applicationUrl={app.url} />;
    case "expiry": return <ExpiryPanel data={data} />;
    case "code":
      return (
        <div className="space-y-4">
          <CodeHealthCard applicationId={app.id} hasGithubRepo={data.branches.some((b) => b.id === "code" && b.state !== "off")} />
          <MoreLink href="/dashboard/settings">Manage the GitHub connection</MoreLink>
        </div>
      );
    case "protection": return <ProtectionLevelsView applicationId={app.id} />;
    case "status-page": return <StatusPageTab applicationId={app.id} applicationName={app.name} />;
  }
}

/** Opens over the middle of the map. A native dialog, so Esc, focus and the backdrop work by themselves. */
export function BranchPanel({ id, data, onClose, onChanged }: { id: PanelId; data: AppMapData; onClose: () => void; onChanged: () => void }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  const branch = data.branches.find((b) => b.id === id);
  return (
    <dialog
      ref={ref}
      aria-labelledby="branch-panel-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="app-map-panel !m-auto w-[calc(100%-1.5rem)] max-w-3xl overflow-hidden rounded-xl border border-border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex max-h-[85dvh] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="branch-panel-title" className="text-base font-semibold">
              {id === "score" ? "Health score" : branch?.label}
              {branch && <span className={cn("ml-2 text-sm font-medium", STATE_TEXT[branch.state])}>{branch.value}</span>}
            </h2>
            <p className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground">{branch?.detail || data.app.name}</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => ref.current?.close()} className="gap-1.5"><X className="h-3.5 w-3.5" /> Close</Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5"><PanelBody key={id} id={id} data={data} onChanged={onChanged} /></div>
      </div>
    </dialog>
  );
}
