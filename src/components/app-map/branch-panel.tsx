"use client";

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
import { LatencyAreaChart } from "@/components/shared/simple-charts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { STATE_TEXT, type PanelId } from "./app-map";

const SEVERITY: Record<string, string> = {
  critical: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  high: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  medium: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  low: "bg-muted text-muted-foreground",
};

function Severity({ level }: { level: string }) {
  return <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium capitalize", SEVERITY[level] ?? SEVERITY.low)}>{level}</span>;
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

function MonitoringPanel({ data }: { data: AppMapData }) {
  const ok = data.responseTimes.filter((r) => r.ms != null) as { at: string; ms: number }[];
  const failed = data.responseTimes.filter((r) => r.ms == null).length;
  return (
    <div className="space-y-4">
      {ok.length ? (
        <div className="rounded-lg border border-border/60 bg-card p-4 text-primary">
          <p className="mb-3 text-sm font-semibold text-foreground">Response time, last 24 hours</p>
          <LatencyAreaChart data={ok.map((r) => ({ time: new Date(r.at).toLocaleTimeString(), value: r.ms }))} />
          <p className="mt-3 text-xs text-muted-foreground">
            {data.responseTimes.length} checks, {failed} failed. Fastest {Math.min(...ok.map((r) => r.ms))} ms, slowest {Math.max(...ok.map((r) => r.ms))} ms.
          </p>
        </div>
      ) : (
        <Empty>No successful checks in the last 24 hours.</Empty>
      )}
      <MoreLink href="/dashboard/monitoring">7 and 30 day history, and past incidents</MoreLink>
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
                <p className="text-sm font-medium text-foreground">{a.title}</p>
                <p className="mt-0.5 break-words text-xs text-muted-foreground">{a.description}</p>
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
        <p role="status" className="text-xs text-muted-foreground">{message}</p>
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
              <span className="min-w-0 truncate font-medium text-foreground">{e.category === "ssl_certificate" ? "SSL certificate" : e.category === "domain" ? "Domain" : e.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {e.days_remaining == null ? "Date unknown" : e.days_remaining < 0 ? "Expired" : `${e.days_remaining} days left`}
                {e.expiry_date && `, ${new Date(e.expiry_date).toLocaleDateString()}`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No dates yet. Run a check on the Expiry page to read your SSL certificate and domain.</Empty>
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

/** Slides over the map. A native dialog, so Esc, focus and the backdrop work by themselves. */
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
      className="app-map-panel m-0 ml-auto h-dvh max-h-none w-full max-w-4xl border-l border-border bg-background p-0 text-foreground backdrop:bg-black/60"
    >
      <div className="flex min-h-full flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-border bg-background px-5 py-4">
          <div className="min-w-0">
            <h2 id="branch-panel-title" className="text-base font-semibold">{id === "score" ? "Health score" : branch?.label}</h2>
            <p className="truncate text-xs text-muted-foreground">
              {data.app.name}
              {branch && <>, <span className={STATE_TEXT[branch.state]}>{branch.value}</span></>}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => ref.current?.close()} className="gap-1.5"><X className="h-3.5 w-3.5" /> Close</Button>
        </header>
        <div className="flex-1 p-5"><PanelBody key={id} id={id} data={data} onChanged={onChanged} /></div>
      </div>
    </dialog>
  );
}
