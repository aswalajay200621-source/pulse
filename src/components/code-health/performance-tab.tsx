"use client";

import * as React from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getPerformanceSummary, type PerfSummary } from "@/app/actions/performance";
import { rate, type Rating, THRESHOLDS } from "@/lib/perf/normalize";

const RANGES = [1, 7, 30] as const;

const ratingCls: Record<Rating, string> = {
  good: "text-emerald-600 dark:text-emerald-400",
  "needs-improvement": "text-amber-600 dark:text-amber-400",
  poor: "text-red-600 dark:text-red-400",
};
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

export function PerformanceTab({ applicationId }: { applicationId: string }) {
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Performance</h2>
          <p className="text-xs text-muted-foreground">
            Real page speed from your visitors (3 out of 4 visits are this fast or faster).
          </p>
        </div>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r}
              onClick={() => setDays(r)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium ${days === r ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground border border-border/60"}`}
            >
              {r === 1 ? "24h" : `${r}d`}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {loading && !data && <p className="text-sm text-muted-foreground">Loading…</p>}

      {empty && (
        <Card>
          <CardContent className="p-4 text-sm space-y-2">
            <p className="font-semibold">No performance data yet</p>
            <p className="text-xs text-muted-foreground">
              Performance is collected automatically by the Pulse browser script (set it up in the Errors tab, under
              Setup &amp; Keys). If it&apos;s already installed, data shows up after visitors open and leave a page.
              Nothing else to add.
            </p>
            <p className="text-xs text-muted-foreground">
              To turn it off, add <code className="font-mono">&amp;perf=0</code> to the script address.
            </p>
          </CardContent>
        </Card>
      )}

      {data && !empty && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {CARDS.map((c) => {
              const v = data.overview[c.key];
              const r = rate(c.metric, v);
              return (
                <Card key={c.key}>
                  <CardContent className="p-4 space-y-1">
                    <p className="text-xs text-muted-foreground">{c.title}</p>
                    <p className="text-2xl font-bold"><Value metric={c.metric} value={v} /></p>
                    <p className="text-[11px] text-muted-foreground">
                      {r ? <span className={ratingCls[r]}>{ratingLabel[r]} · </span> : null}
                      {c.help}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <p className="text-[11px] text-muted-foreground">{data.overview.views.toLocaleString()} page {data.overview.views === 1 ? "load" : "loads"} measured.</p>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Slowest pages</CardTitle>
              <CardDescription className="text-xs">Slowest first. Pages of the same kind are counted together as :id.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {slowPages.length === 0 ? (
                <p className="text-xs text-muted-foreground">No page loads in this period.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground">
                    <tr className="text-left">
                      <th className="py-1.5 pr-3 font-medium">Page</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Loads</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Main content</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Clicks</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Jumping</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Server</th>
                      <th className="py-1.5 font-medium text-right">Load</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slowPages.slice(0, 25).map((p) => (
                      <tr key={p.route} className="border-t border-border/40">
                        <td className="py-1.5 pr-3 font-mono break-all">{p.route}</td>
                        <td className="py-1.5 pr-3 text-right">{p.views}</td>
                        <td className="py-1.5 pr-3 text-right"><Value metric="lcp" value={p.lcp_p75} /></td>
                        <td className="py-1.5 pr-3 text-right"><Value metric="inp" value={p.inp_p75} /></td>
                        <td className="py-1.5 pr-3 text-right"><Value metric="cls" value={p.cls_p75} /></td>
                        <td className="py-1.5 pr-3 text-right"><Value metric="ttfb" value={p.ttfb_p75} /></td>
                        <td className="py-1.5 text-right"><Value metric="load" value={p.load_p75} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Slowest requests behind the scenes</CardTitle>
              <CardDescription className="text-xs">What your pages ask your server for, timed in the visitor&apos;s browser.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {slowApis.length === 0 ? (
                <p className="text-xs text-muted-foreground">No requests in this period.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground">
                    <tr className="text-left">
                      <th className="py-1.5 pr-3 font-medium">Address</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Calls</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Usual</th>
                      <th className="py-1.5 pr-3 font-medium text-right">Slowest visits</th>
                      <th className="py-1.5 font-medium text-right">Failed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slowApis.slice(0, 25).map((a) => (
                      <tr key={a.method + a.endpoint} className="border-t border-border/40">
                        <td className="py-1.5 pr-3 font-mono break-all">
                          <span className="text-muted-foreground">{a.method}</span> {a.endpoint}
                        </td>
                        <td className="py-1.5 pr-3 text-right">{a.calls}</td>
                        <td className="py-1.5 pr-3 text-right"><Value metric="api" value={a.p75_ms} /></td>
                        <td className="py-1.5 pr-3 text-right"><Value metric="api" value={a.p95_ms} /></td>
                        <td className={`py-1.5 text-right ${(a.error_rate ?? 0) > 0.05 ? "text-red-600 dark:text-red-400" : ""}`}>
                          {a.error_rate == null ? "–" : `${Math.round(a.error_rate * 100)}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
