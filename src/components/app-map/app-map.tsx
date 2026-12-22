"use client";

import * as React from "react";
import { Activity, ArrowRight, Bell, Bug, CalendarClock, Clock, Code, Database, Gauge, Globe, Layers, LogIn, ScanSearch, Shield, Wrench, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { timeAgo } from "@/components/bounties/shared";
import { Button } from "@/components/ui/button";
import type { AppMapData } from "@/app/actions/app-map";
import { headline, type BranchId, type BranchState, type MapActivity, type MapBranch, type MapItem } from "@/lib/app-map";

export type PanelId = BranchId | "score";
export type MapFilter = "all" | "failing";

const DOT: Record<BranchState, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-400",
  bad: "bg-rose-500 dark:bg-rose-400",
  off: "bg-muted-foreground/40",
  info: "bg-muted-foreground/40",
  unknown: "bg-muted-foreground/40",
};
const VALUE: Record<BranchState, string> = {
  ok: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-600 dark:text-amber-400",
  bad: "text-rose-600 dark:text-rose-400",
  off: "text-muted-foreground",
  info: "text-muted-foreground",
  unknown: "text-muted-foreground",
};
export const STATE_TEXT: Record<BranchState, string> = { ...VALUE, ok: "text-foreground", info: "text-foreground" };
const TONE: Record<MapItem["tone"], string> = { bad: DOT.bad, warn: DOT.warn, ok: DOT.ok, info: DOT.info };

// Worst first on each side, so what needs attention is always at the top
const RANK: Record<BranchState, number> = { bad: 0, warn: 1, unknown: 2, ok: 3, info: 4, off: 4 };
const isQuiet = (state: BranchState) => state === "off" || state === "info" || state === "unknown";
// A branch that couldn't load counts as failing here: hiding it would look like good news
const isFailing = (b: MapBranch) => b.state === "bad" || b.state === "warn" || b.state === "unknown";

const ICON: Record<BranchId, LucideIcon> = {
  monitoring: Activity,
  "health-check": Database,
  performance: Gauge,
  errors: Bug,
  heartbeat: Clock,
  "login-check": LogIn,
  maintenance: Wrench,
  alerts: Bell,
  security: Shield,
  "deep-scan": ScanSearch,
  expiry: CalendarClock,
  code: Code,
  protection: Layers,
  "status-page": Globe,
};

// Fixed sizes, so the lines can be drawn without measuring the page. They match .app-map-* in globals.css.
const RING = 200;
const CORE = 74;
const isProblem = (state: BranchState) => state === "bad" || state === "warn";
const iconRadius = (state: BranchState) => (isProblem(state) ? 18 : 14);

/** How far round the ring a branch sits, in radians: 0 is level with the centre, negative is above it. */
function angle(index: number, count: number): number {
  const step = count > 1 ? Math.min(36, 126 / (count - 1)) : 0;
  return ((index - (count - 1) / 2) * step * Math.PI) / 180;
}

/** Distance from the centre, sideways and down. Rounded, so server and browser print the same numbers. */
function spot(index: number, count: number): React.CSSProperties {
  const a = angle(index, count);
  return { "--x": `${Math.round(RING * Math.cos(a))}px`, "--y": `${Math.round(RING * Math.sin(a))}px` } as React.CSSProperties;
}

/** Leaves the icon sideways and arrives at the centre circle head-on. */
function linePath(branch: MapBranch, index: number, count: number): string {
  const side = branch.side === "left" ? -1 : 1;
  const a = angle(index, count);
  const end = a * 0.72;
  const x = RING * Math.cos(a) - iconRadius(branch.state);
  const y = RING * Math.sin(a);
  const at = (r: number) => `${(side * r * Math.cos(end)).toFixed(1)} ${(r * Math.sin(end)).toFixed(1)}`;
  return `M${(side * x).toFixed(1)} ${y.toFixed(1)} C${(side * (x - 42)).toFixed(1)} ${y.toFixed(1)} ${at(CORE + 46)} ${at(CORE)}`;
}

function Ring({ sides, active }: { sides: MapBranch[][]; active: BranchId | null }) {
  const lines = sides.flatMap((items) => items.map((b, i) => ({ b, d: linePath(b, i, items.length) })));
  // Drawn last, so the chosen line lies on top
  lines.sort((a, b) => Number(a.b.id === active) - Number(b.b.id === active));
  return (
    <svg aria-hidden width="1" height="1" className="app-map-ring">
      <circle r={RING} fill="none" stroke="currentColor" className="text-border" />
      {lines.map(({ b, d }) => {
        const on = active === b.id;
        return (
          <path
            key={b.id}
            d={d}
            fill="none"
            stroke="currentColor"
            strokeWidth={on ? 2 : isProblem(b.state) ? 1.25 : 1}
            className={cn("transition-colors duration-150", on ? "text-primary" : isProblem(b.state) ? cn(VALUE[b.state], "opacity-60") : "text-border")}
          />
        );
      })}
    </svg>
  );
}

function when(at: string): string {
  return new Date(at).getTime() > Date.now() ? new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : timeAgo(at);
}

/** Response times as thin bars; a failed check is a full-height red one. */
function ResponseBars({ points }: { points: AppMapData["responseTimes"] }) {
  const last = points.slice(-40);
  if (last.length < 2) return null;
  const max = Math.max(...last.map((p) => p.ms ?? 0), 1);
  return (
    <div>
      <div aria-hidden className="flex h-10 items-end gap-px">
        {last.map((p, i) => (
          <span key={i} className={cn("min-w-0 flex-1 rounded-sm", p.ms == null ? "bg-rose-500" : "bg-primary/70")} style={{ height: p.ms == null ? "100%" : `${Math.max(8, (p.ms / max) * 100)}%` }} />
        ))}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">Response time, last {last.length} checks</p>
    </div>
  );
}

function BranchPopup({ id, branch, up, data, onOpen, onClose }: { id: string; branch: MapBranch; up: boolean; data: AppMapData; onOpen: (id: PanelId) => void; onClose: () => void }) {
  return (
    <div id={id} role="group" aria-label={`${branch.label} details`} data-side={branch.side} data-up={up || undefined} className="app-map-popup rounded-lg border border-border bg-popover p-3.5 text-left text-popover-foreground shadow-xl">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold">
            {branch.label} <span className={cn("ml-1 font-mono text-xs font-medium", VALUE[branch.state])}>{branch.value}</span>
          </p>
          {branch.detail !== branch.items[0]?.text && <p className="mt-0.5 line-clamp-3 break-words text-xs text-muted-foreground">{branch.detail}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close details" className="-mr-1.5 -mt-1.5 shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {(branch.id === "monitoring" || branch.facts.length > 0 || branch.items.length > 0) && (
        <div className="mt-3 space-y-3">
          {branch.id === "monitoring" && <ResponseBars points={data.responseTimes} />}
          {branch.facts.length > 0 && (
            <dl className="space-y-1.5 text-xs">
              {branch.facts.map((f) => (
                <div key={f.label} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{f.label}</dt>
                  <dd className="font-mono">{f.at ? when(f.at) : f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {branch.items.length > 0 && (
            <ul className="space-y-2 text-xs">
              {branch.items.map((item, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span aria-hidden className={cn("mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full", TONE[item.tone])} />
                  <span className="line-clamp-2 min-w-0 flex-1 break-words">{item.text}</span>
                  <span className="shrink-0 text-muted-foreground">{[item.note, item.at && when(item.at)].filter(Boolean).join(" ")}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Button size="sm" variant="outline" onClick={() => onOpen(branch.id)} className="mt-3 w-full gap-1.5">
        {branch.state === "off" ? "Open and set up" : "Open full details"} <ArrowRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function Branch({ branch, index, count, open, lit, data, onToggle, onHover, onOpen }: {
  branch: MapBranch;
  index: number;
  count: number;
  open: boolean;
  lit: boolean;
  data: AppMapData;
  onToggle: () => void;
  onHover: (id: BranchId | null) => void;
  onOpen: (id: PanelId) => void;
}) {
  const quiet = isQuiet(branch.state);
  const Icon = ICON[branch.id];
  const popupId = `branch-${branch.id}`;
  return (
    <li className="app-map-branch" data-side={branch.side} data-branch={open ? "open" : undefined} style={spot(index, count)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        onClick={onToggle}
        onMouseEnter={() => onHover(branch.id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(branch.id)}
        onBlur={() => onHover(null)}
        className="app-map-label group flex min-w-0 max-w-full items-center gap-2.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden className="app-map-icon flex h-9 w-9 shrink-0 items-center justify-center">
          <span
            className={cn(
              "flex items-center justify-center rounded-full border bg-background transition-colors",
              isProblem(branch.state) ? "h-9 w-9" : "h-7 w-7",
              lit ? "border-primary text-primary" : quiet ? "border-border text-muted-foreground" : cn("border-current", VALUE[branch.state])
            )}
          >
            <Icon className={isProblem(branch.state) ? "h-4 w-4" : "h-3.5 w-3.5"} />
          </span>
        </span>
        <span className="min-w-0 leading-tight">
          <span className={cn("block truncate text-[13px] transition-colors", isProblem(branch.state) ? "font-semibold text-foreground" : lit ? "text-foreground" : "text-muted-foreground")}>{branch.label}</span>
          <span className={cn("mt-0.5 block truncate text-xs", VALUE[branch.state])}>{branch.value}</span>
        </span>
      </button>
      {open && <BranchPopup id={popupId} branch={branch} up={index >= 4} data={data} onOpen={onOpen} onClose={onToggle} />}
    </li>
  );
}

function ActivityList({ items, onOpen }: { items: MapActivity[]; onOpen: (id: PanelId) => void }) {
  return (
    <section aria-labelledby="map-activity" className="border-t border-border/70 pt-4">
      <h2 id="map-activity" className="text-sm font-semibold text-foreground">Recent activity</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Nothing yet. Alerts and finished scans will show up here.</p>
      ) : (
        <ul className="mt-2 grid gap-x-6 md:grid-cols-2">
          {items.map((a) => (
            <li key={a.id} className="min-w-0">
              <button type="button" onClick={() => onOpen(a.branch)} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", TONE[a.tone])} />
                <span className="min-w-0 flex-1 truncate text-foreground">{a.text}</span>
                <span className="shrink-0 text-muted-foreground">{timeAgo(a.at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MapFilterToggle({ value, onChange }: { value: MapFilter; onChange: (value: MapFilter) => void }) {
  return (
    <div role="group" aria-label="Branches to show" className="inline-flex rounded-lg border border-border p-0.5">
      {([["all", "Show all"], ["failing", "Failing only"]] as const).map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cn("rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", value === id ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function AppMap({ data, filter, onOpen }: { data: AppMapData; filter: MapFilter; onOpen: (id: PanelId) => void }) {
  const [hovered, setHovered] = React.useState<BranchId | null>(null);
  const [openId, setOpenId] = React.useState<BranchId | null>(null);

  React.useEffect(() => {
    if (!openId) return;
    // While the full panel is open on top, its own Esc and clicks must not close the popup behind it
    const covered = () => document.querySelector("dialog[open]") !== null;
    const onPointer = (e: PointerEvent) => {
      if (!covered() && !(e.target as Element).closest?.('[data-branch="open"]')) setOpenId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || covered()) return;
      document.querySelector<HTMLElement>('[data-branch="open"] > button')?.focus();
      setOpenId(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [openId]);

  const { app, score } = data;
  const active = hovered ?? openId;
  const pick = (side: "left" | "right") =>
    data.branches.filter((b) => b.side === side && (filter === "all" || isFailing(b))).sort((a, b) => RANK[a.state] - RANK[b.state]);
  const left = pick("left");
  const right = pick("right");
  const summary = headline(data.branches);

  const list = (items: MapBranch[], side: "left" | "right", title: string) => (
    <section aria-label={title} className={`app-map-list app-map-list-${side}`}>
      <h2 className="app-map-title text-xs font-semibold text-muted-foreground">{title}</h2>
      {items.length ? (
        <ul>
          {items.map((b, i) => (
            <Branch
              key={b.id}
              branch={b}
              index={i}
              count={items.length}
              open={openId === b.id}
              lit={active === b.id}
              data={data}
              onToggle={() => setOpenId((prev) => (prev === b.id ? null : b.id))}
              onHover={setHovered}
              onOpen={onOpen}
            />
          ))}
        </ul>
      ) : (
        <p className="app-map-none text-[13px] text-muted-foreground">Nothing failing</p>
      )}
    </section>
  );

  return (
    <div className="app-map">
      <div className="app-map-grid">
        <p className="app-map-headline text-sm font-semibold text-foreground">{summary.text}</p>
        <Ring sides={[left, right]} active={active} />
        <button
          type="button"
          onClick={() => onOpen("score")}
          aria-label={score == null ? "Open health score" : `Health score ${score} out of 100. Open details`}
          className="app-map-core flex flex-col items-center justify-center rounded-full border border-border bg-card px-4 text-center transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="line-clamp-2 break-words text-[11px] leading-tight text-muted-foreground">{app.name}</span>
          <span className="my-1 text-[44px] font-bold leading-none tracking-tight text-foreground">{score ?? "–"}</span>
          <span className="text-[11px] leading-tight text-muted-foreground">{score == null ? "No score yet" : "out of 100"}</span>
        </button>
        {list(left, "left", "Is it working?")}
        {list(right, "right", "Is it safe and up to date?")}
      </div>
      <ActivityList items={data.activity} onOpen={onOpen} />
    </div>
  );
}

export function AppMapSkeleton() {
  const rows = (side: "left" | "right") => (
    <div className={`app-map-list app-map-list-${side}`}>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="app-map-branch" data-side={side} style={spot(i, 7)}>
          <div className="app-map-label flex items-center gap-2.5">
            <div className="app-map-icon h-9 w-9 shrink-0 animate-pulse rounded-full bg-accent" />
            <div className="h-4 w-24 animate-pulse rounded bg-accent" />
          </div>
        </div>
      ))}
    </div>
  );
  return (
    <div className="app-map" role="status" aria-label="Loading your app">
      <div className="app-map-grid">
        <Ring sides={[]} active={null} />
        <div className="app-map-core animate-pulse rounded-full bg-accent" />
        {rows("left")}
        {rows("right")}
      </div>
    </div>
  );
}
