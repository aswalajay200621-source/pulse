"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, X } from "lucide-react";
import type { AppMapData } from "@/app/actions/app-map";
import { markAlertRead } from "@/app/actions/alerts";
import { scanApplicationExpiries } from "@/app/actions/expiry";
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
import { Fold, List, Note, Panel, Point, Row, Section, dateTime, severityTone, type Tone } from "@/components/shared/panel";
import { ResponseChart, formatMs, formatTime } from "@/components/shared/response-chart";
import { Button } from "@/components/ui/button";
import { plainMessage, severityLabel } from "@/lib/plain-words";
import { cn } from "@/lib/utils";
import { FixButton } from "@/components/shared/fix-button";
import { UpdatesSection } from "@/components/code-health/updates-section";
import { fixForAlert } from "@/lib/fix-prompt";
import { STATE_TEXT, type PanelId } from "./app-map";
import { StartPanel } from "./start-panel";
import { StoryPanel } from "./story-panel";

const TITLE: Partial<Record<PanelId, string>> = { score: "Health score", start: "Set up your app", story: "What happened" };

function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground underline-offset-4 hover:underline">
      {children} <ArrowRight aria-hidden className="h-3.5 w-3.5" />
    </Link>
  );
}

function Stat({ label, value, note, bad }: { label: string; value: string; note: string; bad?: boolean }) {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 text-2xl font-semibold tracking-tight", bad ? "text-rose-600 dark:text-rose-400" : "text-foreground")}>{value}</dd>
      <dd className="mt-1 text-xs leading-relaxed text-muted-foreground">{note}</dd>
    </div>
  );
}

function MonitoringPanel({ data }: { data: AppMapData }) {
  const checks = data.responseTimes;
  const ok = checks.filter((r) => r.ms != null) as { at: string; ms: number }[];
  const failed = checks.length - ok.length;
  const history = <MoreLink href="/dashboard/monitoring">7 and 30 day history, and past outages</MoreLink>;
  if (!checks.length) return <Panel><Note>No checks in the last 24 hours.</Note>{history}</Panel>;

  const sorted = ok.map((r) => r.ms).sort((a, b) => a - b);
  // The middle value: a few slow checks don't change what visitors usually get
  const usual = sorted[Math.floor(sorted.length / 2)];
  const slowest = ok.length ? ok.reduce((a, b) => (b.ms > a.ms ? b : a)) : null;
  const last = checks[checks.length - 1];
  const now = data.branches.find((b) => b.id === "monitoring");
  return (
    <Panel>
      {now?.state === "bad" && (
        <Section title={now.value} hint={now.detail}>
          <div className="flex flex-wrap items-center gap-3"><FixButton fix={{ appName: data.app.name, appUrl: data.app.url, problem: `The website isn't working: ${now.detail}`, evidence: [{ label: "Latest check", text: `${dateTime(last.at)}: ${last.ms == null ? "failed" : "answered"}` }] }} /></div>
        </Section>
      )}
      <Section title="Last 24 hours" hint={last.ms == null ? `The latest check, at ${formatTime(last.at)}, failed.` : `The latest check, at ${formatTime(last.at)}, was answered in ${formatMs(last.ms)}.`}>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 pt-2 sm:grid-cols-4">
          <Stat label="Time online" value={`${Number(((ok.length / checks.length) * 100).toFixed(2))}%`} note={`${ok.length} of ${checks.length} checks`} />
          <Stat label="Failed checks" value={String(failed)} note={failed ? (slowest ? "Red marks below" : "It never answered") : "None failed"} bad={failed > 0} />
          <Stat label="Usual speed" value={slowest ? formatMs(usual) : "None"} note={slowest ? "Half were this fast" : "No answers"} />
          <Stat label="Slowest" value={slowest ? formatMs(slowest.ms) : "None"} note={slowest ? `At ${formatTime(slowest.at)}` : "No answers"} />
        </dl>
      </Section>
      {slowest && (
        <Section title="Speed" hint="Lower is faster. Point at the chart to see any check.">
          <div className="pt-2"><ResponseChart points={checks} /></div>
        </Section>
      )}
      <List>
        <Fold title="Every check" value={checks.length}>
          <div className="panel-scroll max-h-72 divide-y divide-border/60 overflow-y-auto pr-3">
            {[...checks].reverse().map((c) => (
              <Row key={c.at} title={c.ms == null ? "Failed" : "Answered"} note={dateTime(c.at)} value={c.ms == null ? "No answer" : formatMs(c.ms)} valueTone={c.ms == null ? "bad" : "off"} />
            ))}
          </div>
        </Fold>
      </List>
      {history}
    </Panel>
  );
}

function AlertsPanel({ data, onChanged }: { data: AppMapData; onChanged: () => void }) {
  const [read, setRead] = React.useState<Set<string>>(new Set());
  if (!data.alerts.length) return <Note>No alerts for this app. If something breaks, it shows up here.</Note>;

  const isRead = (a: AppMapData["alerts"][number]) => a.is_read || read.has(a.id);
  const markRead = async (id: string) => {
    const res = await markAlertRead(id, true);
    if (!res.ok) return;
    setRead((prev) => new Set(prev).add(id));
    onChanged();
  };
  const row = (a: AppMapData["alerts"][number]) => {
    const fix = isRead(a) ? null : fixForAlert({ ...a, title: plainMessage(a.title), description: plainMessage(a.description) }, data.app);
    return (
    <Fold key={a.id} tone={isRead(a) ? "off" : severityTone(a.severity)} title={plainMessage(a.title)} note={timeAgo(a.created_at)} value={severityLabel(a.severity)}>
      {a.description && <Note>{plainMessage(a.description)}</Note>}
      <p className="text-[13px] text-muted-foreground">{dateTime(a.created_at)}</p>
      {!isRead(a) && (
        <div className="flex flex-wrap items-center gap-2">
          {fix && <FixButton fix={fix} />}
          <Button size="sm" variant="outline" onClick={() => markRead(a.id)}>Mark as read</Button>
        </div>
      )}
    </Fold>
    );
  };
  const unread = data.alerts.filter((a) => !isRead(a));
  const older = data.alerts.filter(isRead);
  return (
    <Panel>
      {unread.length > 0 ? <List>{unread.map(row)}</List> : <Note>You have read every alert.</Note>}
      {older.length > 0 && <List><Fold title="Already read" value={older.length}><List>{older.map(row)}</List></Fold></List>}
      <MoreLink href="/dashboard/alerts">All alerts</MoreLink>
    </Panel>
  );
}

function SecurityPanel({ data, onChanged }: { data: AppMapData; onChanged: () => void }) {
  const [running, setRunning] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: Tone; text: string } | null>(null);
  const scan = async () => {
    setRunning(true);
    setMessage(null);
    const res = await triggerManualScan(data.app.id);
    setMessage(res.error ? { tone: "bad", text: res.error } : { tone: "ok", text: "Scan finished." });
    setRunning(false);
    onChanged();
  };
  return (
    <Panel>
      <Section
        title={data.findings.length ? "Things to fix" : "Nothing to fix"}
        hint={data.lastScanAt ? `Last scan ${timeAgo(data.lastScanAt)}. Open an issue to see what it means and how to fix it.` : "Your app hasn't been scanned yet."}
        action={<Button size="sm" onClick={scan} disabled={running}>{running ? "Scanning..." : "Scan now"}</Button>}
      >
        {message && <Note tone={message.tone}>{message.text}</Note>}
        {data.findings.length > 0 && (
          <List>
            {data.findings.map((f) => (
              <Fold key={f.id} tone={severityTone(f.severity)} title={f.title} value={severityLabel(f.severity)}>
                <Point title="What is it?">{f.problem}</Point>
                <Point title="Why does it matter?">{f.matters}</Point>
                <Point title="How to fix it">{f.fix}</Point>
                <div className="flex flex-wrap items-center gap-3"><FixButton fix={{ appName: data.app.name, appUrl: data.app.url, problem: f.title, meaning: `${f.problem} ${f.matters}`, where: f.where, change: `${f.fix}\n${f.developerFix}` }} /></div>
                <Fold title="Details for your developer">
                  <Point title="Fix">{f.developerFix}</Point>
                  {f.where && <Point title="What the scan saw">{f.where}</Point>}
                </Fold>
              </Fold>
            ))}
          </List>
        )}
      </Section>
      <MoreLink href="/dashboard/security">Open the Security page</MoreLink>
    </Panel>
  );
}

function ExpiryPanel({ data, onChanged }: { data: AppMapData; onChanged: () => void }) {
  const [checking, setChecking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const check = async () => {
    setChecking(true);
    setError(null);
    const res = await scanApplicationExpiries();
    if (res.error) setError(res.limited ? res.error : "We couldn't check the dates. Try again.");
    onChanged();
    setChecking(false);
  };
  return (
    <Panel>
      <Section
        title={data.expiries.length ? "When things run out" : "No dates yet"}
        hint="If your security certificate or web address runs out, people can't open your site."
        action={<Button size="sm" variant={data.expiries.length ? "outline" : "default"} onClick={check} disabled={checking}>{checking ? "Checking..." : "Check now"}</Button>}
      >
        {error && <Note tone="bad">{error}</Note>}
        {data.expiries.length > 0 && (
          <List>
            {data.expiries.map((e, i) => {
              const days = e.days_remaining;
              return (
                <Row
                  key={i}
                  tone={days == null ? "off" : days <= 7 ? "bad" : days <= 30 ? "warn" : "ok"}
                  title={e.category === "ssl_certificate" ? "Security certificate" : e.category === "domain" ? "Web address" : e.name}
                  note={e.expiry_date ? `Until ${new Date(e.expiry_date).toLocaleDateString([], { dateStyle: "medium" })}` : "Pulse couldn't find the date"}
                  value={days == null ? "Unknown" : days < 0 ? "Expired" : days === 1 ? "1 day left" : `${days} days left`}
                />
              );
            })}
          </List>
        )}
      </Section>
      <MoreLink href="/dashboard/expiry">Add your own reminders</MoreLink>
    </Panel>
  );
}

function PanelBody({ id, data, onChanged }: { id: PanelId; data: AppMapData; onChanged: () => void | Promise<void> }) {
  const { app } = data;
  switch (id) {
    case "start": return <StartPanel data={data} onChanged={onChanged} />;
    case "story": return <StoryPanel data={data} />;
    case "score": return <HealthScoreCard applicationId={app.id} />;
    case "monitoring": return <MonitoringPanel data={data} />;
    case "health-check": return <HealthCheckTab applicationId={app.id} applicationName={app.name} applicationUrl={app.url} initialPath={app.health_check_path} initialEnabled={app.health_check_enabled} />;
    case "errors": return <ErrorReportingTab applicationId={app.id} applicationName={app.name} applicationUrl={app.url} connected={data.branches.some((b) => b.id === "errors" && b.state !== "off")} />;
    case "performance": return <PerformanceTab applicationId={app.id} app={app} />;
    case "heartbeat": return <HeartbeatTab applicationId={app.id} app={app} />;
    case "login-check": return <FlowCheckSection applicationId={app.id} app={app} domainVerified={data.domainVerified} onChanged={onChanged} />;
    case "maintenance": return <MaintenanceTab applicationId={app.id} />;
    case "alerts": return <AlertsPanel data={data} onChanged={onChanged} />;
    case "security": return <SecurityPanel data={data} onChanged={onChanged} />;
    case "deep-scan": return <DeepScanTab applicationId={app.id} applicationName={app.name} applicationUrl={app.url} onChanged={onChanged} />;
    case "expiry": return <ExpiryPanel data={data} onChanged={onChanged} />;
    case "code":
      return (
        <div className="space-y-8">
          <UpdatesSection data={data} />
          <CodeHealthCard applicationId={app.id} hasGithubRepo={data.repoLinked} />
          <MoreLink href="/dashboard/settings?tab=github">Change the GitHub connection</MoreLink>
        </div>
      );
    case "protection": return <ProtectionLevelsView applicationId={app.id} />;
    case "status-page": return <StatusPageTab applicationId={app.id} applicationName={app.name} />;
  }
}

/** Opens over the middle of the map. A native dialog, so Esc, focus and the backdrop work by themselves. */
export function BranchPanel({ id, data, onClose, onChanged }: { id: PanelId; data: AppMapData; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      dialog.focus(); // otherwise the Close button opens with a focus ring
    }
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
      tabIndex={-1}
      aria-labelledby="branch-panel-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="app-map-panel !m-auto w-[calc(100%-1.5rem)] max-w-3xl overflow-hidden rounded-xl border border-border bg-background p-0 text-foreground shadow-2xl outline-none backdrop:bg-black/60"
    >
      <div className="flex max-h-[85dvh] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 px-5 pb-5 pt-6 sm:px-8 sm:pt-7">
          <div className="min-w-0">
            <h2 id="branch-panel-title" className="text-lg font-semibold leading-6 tracking-tight">
              {TITLE[id] ?? branch?.label}
              {branch && <span className={cn("ml-2 text-sm font-medium", STATE_TEXT[branch.state])}>{branch.value}</span>}
            </h2>
            <p className="mt-1 line-clamp-2 break-words text-[13px] text-muted-foreground">{branch?.detail || data.app.name}</p>
          </div>
          <Button size="icon" variant="ghost" aria-label="Close" onClick={() => ref.current?.close()} className="-mr-2 -mt-1.5 shrink-0 text-muted-foreground"><X className="h-5 w-5" /></Button>
        </header>
        <div className="panel-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 pt-1 sm:px-8"><PanelBody key={id} id={id} data={data} onChanged={onChanged} /></div>
      </div>
    </dialog>
  );
}
