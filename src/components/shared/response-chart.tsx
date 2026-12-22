"use client";

import * as React from "react";
import { bucketResponses, type ResponseBucket, type ResponsePoint } from "@/lib/monitoring/response-buckets";
import { cn } from "@/lib/utils";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HEIGHT = 220;
const STEPS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000];

export const formatMs = (n: number) => `${Math.round(n).toLocaleString()} ms`;
export const formatTime = (at: string | number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Whole hours (or days) on the reader's clock, few enough that the labels never touch. */
function timeTicks(from: number, to: number): number[] {
  const span = to - from;
  if (span > 1.5 * DAY) {
    const every = span > 15 * DAY ? 5 : span > 8 * DAY ? 2 : 1;
    const day = new Date(from);
    day.setHours(24, 0, 0, 0);
    const days: number[] = [];
    for (; day.getTime() <= to; day.setDate(day.getDate() + every)) days.push(day.getTime());
    return days;
  }
  const every = span > 12 * HOUR ? 4 : span > 5 * HOUR ? 2 : 1;
  const tick = new Date(from);
  tick.setMinutes(0, 0, 0);
  const ticks: number[] = [];
  for (; tick.getTime() <= to; tick.setHours(tick.getHours() + 1)) {
    if (tick.getTime() >= from && tick.getHours() % every === 0) ticks.push(tick.getTime());
  }
  return ticks;
}

function tickLabel(t: number, span: number): string {
  if (span <= 1.5 * DAY) return new Date(t).toLocaleTimeString([], { hour: "numeric" });
  return new Date(t).toLocaleDateString([], span > 8 * DAY ? { month: "short", day: "numeric" } : { weekday: "short" });
}

function bucketLabel(b: ResponseBucket): string {
  if (b.start === b.end) return formatTime(b.start);
  const day = new Date(b.start).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${formatTime(b.start)} to ${formatTime(b.end)}`;
}

/**
 * Response time over a period. Points are placed by their real time, and missing or failed checks break the line.
 * Periods longer than a day and a half are grouped: the line is the usual time, the shading reaches the slowest check.
 */
export function ResponseChart({ points }: { points: ResponsePoint[] }) {
  const [picked, setPicked] = React.useState<number | null>(null);
  const buckets = React.useMemo(() => bucketResponses(points, -new Date().getTimezoneOffset() * 60_000), [points]);
  if (!buckets.some((b) => b.slowest)) return null;

  const grouped = buckets[0].end > buckets[0].start;
  const times = buckets.map((b) => (b.start + b.end) / 2);
  const from = times[0];
  const to = times[times.length - 1];
  const x = (t: number) => (to === from ? 50 : ((t - from) / (to - from)) * 100);

  const slowest = buckets.flatMap((b, i) => (b.slowest ? [{ i, ...b.slowest }] : [])).reduce((a, b) => (b.ms > a.ms ? b : a));
  // 15% headroom keeps the "slowest" label inside the plot
  const step = STEPS.find((s) => (slowest.ms * 1.15) / s <= 4) ?? Math.ceil(slowest.ms / 4 / 10_000) * 10_000;
  const top = Math.max(1, Math.ceil((slowest.ms * 1.15) / step)) * step;
  const y = (ms: number) => 100 - (ms / top) * 100;

  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  const longGap = (gaps[Math.floor(gaps.length / 2)] ?? 0) * 3;
  // Unbroken stretches of the line
  const runs: number[][] = [];
  buckets.forEach((b, i) => {
    if (b.ms == null) return;
    const joined = i > 0 && buckets[i - 1].ms != null && times[i] - times[i - 1] <= longGap;
    if (joined) runs[runs.length - 1].push(i);
    else runs.push([i]);
  });
  const at = (i: number, ms: number) => `${x(times[i])} ${y(ms)}`;
  const line = runs.map((run) => `M${run.map((i) => at(i, buckets[i].ms!)).join("L")}h0`).join("");
  const shade = grouped
    ? runs.map((run) => `M${run.map((i) => at(i, buckets[i].slowest!.ms)).join("L")}L${[...run].reverse().map((i) => at(i, buckets[i].ms!)).join("L")}Z`).join("")
    : "";

  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const pointer = ((e.clientX - box.left) / box.width) * 100;
    setPicked(times.reduce((best, t, i) => (Math.abs(x(t) - pointer) < Math.abs(x(times[best]) - pointer) ? i : best), 0));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!move) return;
    e.preventDefault();
    setPicked((p) => Math.min(buckets.length - 1, Math.max(0, (p ?? buckets.length - 1) + move)));
  };

  const shown = picked != null ? buckets[picked] : undefined;
  const failedText = (b: ResponseBucket) => (grouped ? `${b.failed} of ${b.total} checks failed` : "Check failed");
  const describe = (b: ResponseBucket) =>
    [bucketLabel(b), b.ms != null && `${grouped ? "usually " : ""}${formatMs(b.ms)}`, grouped && b.slowest && `slowest ${formatMs(b.slowest.ms)}`, b.failed > 0 && failedText(b)].filter(Boolean).join(", ");
  const shownX = shown ? x(times[picked!]) : 0;
  const slowX = x(times[slowest.i]);
  // Labels near an edge grow inwards instead of leaving the plot
  const align = (at: number) => (at < 12 ? "0" : at > 88 ? "-100%" : "-50%");

  return (
    <div className="flex text-xs text-muted-foreground">
      <div aria-hidden className="relative mr-3 w-14 shrink-0 text-right tabular-nums" style={{ height: HEIGHT }}>
        {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => (
          <span key={i} className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${y(i * step)}%` }}>{formatMs(i * step)}</span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Response time over the period. Use the left and right arrow keys."
          aria-valuemin={1}
          aria-valuemax={buckets.length}
          aria-valuenow={(picked ?? buckets.length - 1) + 1}
          aria-valuetext={shown ? describe(shown) : `Slowest ${formatMs(slowest.ms)}, ${new Date(slowest.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setPicked(null)}
          onBlur={() => setPicked(null)}
          onKeyDown={onKey}
          className="relative cursor-crosshair touch-pan-y rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ height: HEIGHT }}
        >
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => (
            <span key={i} aria-hidden className={cn("absolute inset-x-0 h-px", i === 0 ? "bg-muted-foreground/40" : "bg-border")} style={{ top: `${y(i * step)}%` }} />
          ))}
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            {shade && <path d={shade} fill="currentColor" className="text-primary/20" />}
            <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="text-primary" />
          </svg>
          {buckets.map((b, i) => b.failed > 0 && <span key={i} aria-hidden className="absolute bottom-0 h-4 w-1 -translate-x-1/2 rounded-t-sm bg-rose-500" style={{ left: `${x(times[i])}%` }} />)}

          {picked == null && (
            <>
              <span aria-hidden className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card" style={{ left: `${slowX}%`, top: `${y(slowest.ms)}%` }} />
              <span aria-hidden className="absolute whitespace-nowrap font-medium text-foreground" style={{ left: `${slowX}%`, top: `${y(slowest.ms)}%`, transform: `translate(${align(slowX)}, calc(-100% - 8px))` }}>
                Slowest, {formatMs(slowest.ms)}
              </span>
            </>
          )}
          {shown && (
            <>
              <span aria-hidden className="absolute inset-y-0 w-px bg-muted-foreground/60" style={{ left: `${shownX}%` }} />
              {shown.ms != null && <span aria-hidden className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card" style={{ left: `${shownX}%`, top: `${y(shown.ms)}%` }} />}
              <div aria-hidden className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-1.5 shadow-lg" style={shownX > 50 ? { right: `calc(${100 - shownX}% + 10px)` } : { left: `calc(${shownX}% + 10px)` }}>
                {shown.ms != null && <p className="text-sm font-semibold text-foreground">{formatMs(shown.ms)}{grouped && <span className="text-xs font-normal text-muted-foreground"> usually</span>}</p>}
                {grouped && shown.slowest && <p><span className="font-medium text-foreground">{formatMs(shown.slowest.ms)}</span> slowest</p>}
                {shown.failed > 0 && <p className="font-semibold text-rose-600 dark:text-rose-400">{failedText(shown)}</p>}
                <p>{bucketLabel(shown)}</p>
              </div>
            </>
          )}
        </div>
        <div aria-hidden className="relative mt-2 h-4">
          {timeTicks(from, to).map((t, i) => (
            // Phones only have room for every other hour label
            <span key={t} className={cn("absolute whitespace-nowrap", i % 2 === 1 && "hidden sm:block")} style={{ left: `${x(t)}%`, transform: `translateX(${x(t) < 4 ? "0" : x(t) > 96 ? "-100%" : "-50%"})` }}>
              {tickLabel(t, to - from)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
