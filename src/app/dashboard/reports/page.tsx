"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, Plus, Printer } from "lucide-react";
import { generateWeeklyReport, getWeeklyReports, type WeeklyReportRecord } from "@/app/actions/reports";
import { EmptyState } from "@/components/shared/empty-state";
import { DOT, TONE_TEXT, type Tone } from "@/components/shared/panel";
import { formatMs } from "@/components/shared/response-chart";
import { Button } from "@/components/ui/button";
import { plainMessage } from "@/lib/plain-words";
import { cn } from "@/lib/utils";

const DATES = new Intl.DateTimeFormat([], { dateStyle: "medium" });
const week = (r: WeeklyReportRecord) => DATES.formatRange(new Date(r.period_start), new Date(r.period_end));
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Where a "what to do next" line can be acted on. */
const PAGES: [RegExp, string][] = [
  [/open monitoring/i, "/dashboard/monitoring"],
  [/open security/i, "/dashboard/security"],
  [/open expiry/i, "/dashboard/expiry"],
];

function summary(r: WeeklyReportRecord): string {
  return [
    r.uptime_percentage === null ? "No checks yet" : `${r.uptime_percentage}% online`,
    r.downtime_incidents ? count(r.downtime_incidents, "outage", "outages") : "no outages",
    r.new_findings ? count(r.new_findings, "new security issue", "new security issues") : "no new security issues",
  ].join(", ");
}

function Stat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: Tone }) {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="mt-1.5 text-2xl font-semibold tracking-tight text-foreground">{value}</dd>
      <dd className="mt-1.5 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
        {tone && <span aria-hidden className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", DOT[tone])} />}
        {note}
      </dd>
    </div>
  );
}

function ReportBody({ report: r }: { report: WeeklyReportRecord }) {
  const outagesLeft = r.downtime_incidents - r.recovery_events;
  const findingsLeft = r.new_findings - r.resolved_findings;
  const actions = (r.recommended_actions || []).map(plainMessage).filter(Boolean);
  return (
    <div className="space-y-8 border-t border-border/60 px-4 py-6 sm:px-6">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
        <Stat label="Time online" value={r.uptime_percentage === null ? "No data" : `${r.uptime_percentage}%`} note={`${count(r.apps_monitored, "app", "apps")} watched`} />
        <Stat label="Average speed" value={r.avg_response_time === null ? "No data" : formatMs(r.avg_response_time)} note="Lower is faster" />
        <Stat label="Outages" value={String(r.downtime_incidents)} tone={outagesLeft > 0 ? "bad" : r.downtime_incidents ? "ok" : undefined} note={!r.downtime_incidents ? "None this week" : outagesLeft > 0 ? `${outagesLeft} not over yet` : "All over"} />
        <Stat label="New security issues" value={String(r.new_findings)} tone={findingsLeft > 0 ? "warn" : r.new_findings ? "ok" : undefined} note={!r.new_findings ? "None this week" : findingsLeft > 0 ? `${r.resolved_findings} fixed, ${findingsLeft} left` : "All fixed"} />
      </dl>
      <section>
        <h3 className="text-sm font-semibold text-foreground">What to do next</h3>
        {actions.length ? (
          <ul className="mt-3 divide-y divide-border/60 border-y border-border/60">
            {actions.map((action) => {
              const href = PAGES.find(([words]) => words.test(action))?.[1];
              return (
                <li key={action} className="flex items-center justify-between gap-4 py-3.5 text-[13px] leading-relaxed text-foreground">
                  <span className="min-w-0 break-words">{action}</span>
                  {href && (
                    <Link href={href} className="inline-flex shrink-0 items-center gap-1 rounded-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring print:hidden">
                      Open <ArrowRight aria-hidden className="h-3.5 w-3.5" />
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-1.5 text-[13px] text-muted-foreground">Nothing to do this week.</p>
        )}
      </section>
      <Button variant="outline" size="sm" onClick={() => window.print()} className="gap-1.5 print:hidden">
        <Printer aria-hidden className="h-3.5 w-3.5" /> Print this report
      </Button>
    </div>
  );
}

export default function WeeklyReportsPage() {
  const [reports, setReports] = React.useState<WeeklyReportRecord[] | null>(null);
  const [hasThisWeek, setHasThisWeek] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [generating, setGenerating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const res = await getWeeklyReports().catch(() => null);
    if (!res?.reports) {
      setError("We couldn't load your reports. Refresh the page to try again.");
      return;
    }
    setReports(res.reports);
    setHasThisWeek(Boolean(res.hasThisWeek));
    setOpenId(res.reports[0]?.id ?? null);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const generate = async () => {
    setGenerating(true);
    setError(null);
    const res = await generateWeeklyReport().catch(() => null);
    if (res?.report) await load();
    else setError("We couldn't make the report. Try again.");
    setGenerating(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-border/60 pb-6 print:hidden sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Weekly reports</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {hasThisWeek ? "How your apps did each week. The next report comes on Monday." : "How your apps did each week."}
          </p>
        </div>
        {reports && reports.length > 0 && !hasThisWeek && (
          <Button onClick={generate} disabled={generating} className="gap-1.5 self-start sm:self-auto">
            <Plus aria-hidden className="h-4 w-4" /> {generating ? "Making it..." : "Make this week's report"}
          </Button>
        )}
      </div>

      {error && <p role="alert" className={cn("text-sm print:hidden", TONE_TEXT.bad)}>{error}</p>}

      {!reports ? (
        !error && <div role="status" aria-label="Loading" className="h-24 animate-pulse rounded-xl border border-border/70 bg-card" />
      ) : reports.length === 0 ? (
        <EmptyState
          title="No reports yet"
          description="Pulse makes one every Monday. You can also make the first one now."
          actionLabel={generating ? "Making it..." : "Make this week's report"}
          onAction={() => !generating && generate()}
        />
      ) : (
        <ul className="space-y-3">
          {reports.map((r, i) => {
            const open = r.id === openId;
            return (
              <li key={r.id} className={cn("overflow-hidden rounded-xl border border-border/70 bg-card transition-colors", !open && "hover:border-foreground/25 print:hidden")}>
                <h2>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : r.id)}
                    className="flex w-full items-center gap-4 rounded-xl px-4 py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-6 sm:py-5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-[15px] font-semibold text-foreground">{week(r)}</span>
                        {i === 0 && <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-foreground print:hidden">Latest</span>}
                      </span>
                      <span className="mt-1 block text-[13px] leading-relaxed text-muted-foreground">{summary(r)}</span>
                    </span>
                    <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform print:hidden", open && "rotate-180")} />
                  </button>
                </h2>
                {open && <ReportBody report={r} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
