"use client";

import * as React from "react";
import Link from "next/link";
import { getPerformanceSummary, type PerfSummary } from "@/app/actions/performance";
import { Fold, List, Note, Panel, Row, Section, type Tone } from "@/components/shared/panel";
import { FixButton } from "@/components/shared/fix-button";
import { cn } from "@/lib/utils";
import { rate, type Rating, THRESHOLDS } from "@/lib/perf/normalize";

const RANGES = [1, 7, 30] as const;

const ratingCls: Record<Rating, string> = {
  good: "text-emerald-600 dark:text-emerald-400",
  "needs-improvement": "text-amber-600 dark:text-amber-400",
  poor: "text-red-600 dark:text-red-400",
};
const ratingTone: Record<Rating, Tone> = { good: "ok", "needs-improvement": "warn", poor: "bad" };
const ratingLabel: Record<Rating, string> = { good: "Good", "needs-improvement": "Needs work", poor: "Slow" };

function fmtMs(v: number | null): string {
  if (v == null) return "–";
  return v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`;
}
function fmtCls(v: number | null): string {
  return v == null ? "–" : v.toFixed(3);
}

function Value({ metric, value }: { metric: keyof typeof THRESHOLDS; value: number | null }) {
  const r = rate(metric, value);
  return <span className={r ? ratingCls[r] : "text-muted-foreground"}>{metric === "cls" ? fmtCls(value) : fmtMs(value)}</span>;
}

const CARDS: { metric: keyof typeof THRESHOLDS; key: keyof PerfSummary["overview"]; title: string; help: string }[] = [
  { metric: "lcp", key: "lcp_p75", title: "Main content appears", help: "How long until people see the main part of the page. Good: under 2.5 s." },
  { metric: "inp", key: "inp_p75", title: "Reaction to clicks", help: "How fast the page reacts to clicks and typing. Good: under 200 ms." },
  { metric: "cls", key: "cls_p75", title: "Page jumping", help: "How much the page jumps while loading. Good: under 0.1." },
  { metric: "ttfb", key: "ttfb_p75", title: "Server starts answering", help: "Time until your server starts answering. Good: under 0.8 s." },
  { metric: "fcp", key: "fcp_p75", title: "Something appears", help: "How long people look at a blank page. Good: under 1.8 s." },
  { metric: "load", key: "load_p75", title: "Full page load", help: "Until everything has loaded. Good: under 3 s." },
];

export function PerformanceTab({ applicationId, app }: { applicationId: string; app: { name: string; url: string } }) {
  const [days, setDays] = React.useState<number>(7);
  const [data, setData] = React.useState<PerfSummary | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    getPerformanceSummary(applicationId, days).then((res) => {
      if (!alive) return;
      if (res.success) {
        setData(res.data);
        setError(null);
      } else setError(res.error);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [applicationId, days]);

  const empty = data && data.overview.views === 0 && data.apis.length === 0;
  const slowPages = data ? [...data.pages].sort((a, b) => (b.lcp_p75 ?? b.load_p75 ?? 0) - (a.lcp_p75 ?? a.load_p75 ?? 0)) : [];
  const slowApis = data ? [...data.apis].sort((a, b) => (b.p75_ms ?? 0) - (a.p75_ms ?? 0)) : [];

  const slow = data ? CARDS.filter((c) => ["poor", "needs-improvement"].includes(rate(c.metric, data.overview[c.key]) ?? "")) : [];

  const th = "py-2.5 pl-3 text-right font-medium first:pl-0 first:text-left";
  const td = "py-2.5 pl-3 text-right tabular-nums";

  return (
    <Panel>
      {error && <Note tone="bad">{error}</Note>}
      {loading && !data && <Note>Loading...</Note>}

      {empty && (
        <Section title="No data yet" hint="Pulse measures speed with its small script on your site. If the script is already there, results appear after people visit a page and leave it.">
          <Link href={`/dashboard/applications/${applicationId}?tab=errors`} className="inline-flex h-8 items-center rounded-md border border-border px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Set up the script
          </Link>
        </Section>
      )}

      {data && !empty && (
        <>
          <Section
            title="How fast your pages are"
            hint={`From ${data.overview.views.toLocaleString()} real ${data.overview.views === 1 ? "visit" : "visits"}. 3 out of 4 visits are this fast or faster.`}
            action={
              <div role="group" aria-label="Period" className="inline-flex rounded-md border border-border p-0.5">
                {RANGES.map((r) => (
                  <button key={r} type="button" aria-pressed={days === r} onClick={() => setDays(r)} className={cn("rounded px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", days === r ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}>
                    {r === 1 ? "24 hours" : `${r} days`}
                  </button>
                ))}
              </div>
            }
          >
            <List>
              {CARDS.map((c) => {
                const v = data.overview[c.key];
                const r = rate(c.metric, v);
                return (
                  <Row key={c.key} tone={r ? ratingTone[r] : "off"} title={c.title} note={c.help} value={<>{r && <span className="mr-2">{ratingLabel[r]}</span>}<span className="font-medium text-foreground">{c.metric === "cls" ? fmtCls(v) : fmtMs(v)}</span></>} />
                );
              })}
            </List>
            {slow.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <FixButton
                  fix={{
                    appName: app.name,
                    appUrl: app.url,
                    problem: `Pages are slower than they should be: ${slow.map((c) => c.title.toLowerCase()).join(", ")}`,
                    meaning: slow.map((c) => `${c.title}: ${c.help}`).join("\n"),
                    change: "Find what makes the slowest pages slow, such as large images, big scripts, slow requests or missing sizes, and fix the biggest cause first.",
                    evidence: [
                      { label: "Measured from real visits", text: slow.map((c) => `${c.title}: ${c.metric === "cls" ? fmtCls(data.overview[c.key]) : fmtMs(data.overview[c.key])}`).join("\n") },
                      { label: "Slowest pages", text: slowPages.slice(0, 5).map((p) => `${p.route}: ${fmtMs(p.lcp_p75 ?? p.load_p75)}`).join("\n") },
                      { label: "Slowest requests", text: slowApis.slice(0, 5).map((a) => `${a.method} ${a.endpoint}: ${fmtMs(a.p75_ms)}`).join("\n") },
                    ],
                  }}
                />
              </div>
            )}
          </Section>

          <List>
            <Fold title="Slowest pages" note="Similar pages are counted together" value={slowPages.length}>
              {slowPages.length === 0 ? (
                <Note>No visits in this period.</Note>
              ) : (
                <div className="panel-scroll overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-muted-foreground">
                      <tr><th className={th}>Page</th><th className={th}>Visits</th><th className={th}>Main content</th><th className={th}>Clicks</th><th className={th}>Jumping</th><th className={th}>Server</th><th className={th}>Full load</th></tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {slowPages.slice(0, 25).map((p) => (
                        <tr key={p.route}>
                          <td className="min-w-32 break-all py-2.5 text-foreground">{p.route}</td>
                          <td className={td}>{p.views}</td>
                          <td className={td}><Value metric="lcp" value={p.lcp_p75} /></td>
                          <td className={td}><Value metric="inp" value={p.inp_p75} /></td>
                          <td className={td}><Value metric="cls" value={p.cls_p75} /></td>
                          <td className={td}><Value metric="ttfb" value={p.ttfb_p75} /></td>
                          <td className={td}><Value metric="load" value={p.load_p75} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Fold>
            <Fold title="Slowest requests" note="What your pages ask your server for" value={slowApis.length}>
              {slowApis.length === 0 ? (
                <Note>No requests in this period.</Note>
              ) : (
                <div className="panel-scroll overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-muted-foreground">
                      <tr><th className={th}>Address</th><th className={th}>Times</th><th className={th}>Usual</th><th className={th}>Slowest visits</th><th className={th}>Failed</th></tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {slowApis.slice(0, 25).map((a) => (
                        <tr key={a.method + a.endpoint}>
                          <td className="min-w-32 break-all py-2.5 text-foreground"><span className="text-muted-foreground">{a.method}</span> {a.endpoint}</td>
                          <td className={td}>{a.calls}</td>
                          <td className={td}><Value metric="api" value={a.p75_ms} /></td>
                          <td className={td}><Value metric="api" value={a.p95_ms} /></td>
                          <td className={cn(td, (a.error_rate ?? 0) > 0.05 && "text-rose-600 dark:text-rose-400")}>{a.error_rate == null ? "–" : `${Math.round(a.error_rate * 100)}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Fold>
          </List>
        </>
      )}
    </Panel>
  );
}
