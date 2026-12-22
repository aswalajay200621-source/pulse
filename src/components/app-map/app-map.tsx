"use client";

import * as React from "react";
import {
  Activity, Bell, Bug, CalendarClock, CodeXml, Database, ExternalLink, Gauge, Globe, HeartPulse,
  KeyRound, Layers, Radar, ShieldCheck, Wrench, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { timeAgo } from "@/components/bounties/shared";
import type { AppMapData } from "@/app/actions/app-map";
import type { BranchId, BranchState, MapActivity, MapBranch } from "@/lib/app-map";

export type PanelId = BranchId | "score";

export const BRANCH_ICON: Record<BranchId, LucideIcon> = {
  monitoring: Activity,
  "health-check": Database,
  errors: Bug,
  performance: Gauge,
  heartbeat: HeartPulse,
  "login-check": KeyRound,
  maintenance: Wrench,
  alerts: Bell,
  security: ShieldCheck,
  "deep-scan": Radar,
  expiry: CalendarClock,
  code: CodeXml,
  protection: Layers,
  "status-page": Globe,
};

const LINE: Record<BranchState, string> = {
  ok: "text-primary/45",
  warn: "text-amber-500",
  bad: "text-rose-500",
  off: "text-muted-foreground/35",
  info: "text-muted-foreground/50",
  unknown: "text-muted-foreground/35",
};
const DOT: Record<BranchState, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-rose-500",
  off: "bg-muted-foreground/40",
  info: "bg-muted-foreground/70",
  unknown: "bg-muted-foreground/40",
};
export const STATE_TEXT: Record<BranchState, string> = {
  ok: "text-foreground",
  warn: "text-amber-600 dark:text-amber-400",
  bad: "text-rose-600 dark:text-rose-400",
  off: "text-muted-foreground",
  info: "text-foreground",
  unknown: "text-muted-foreground",
};

// Every branch row has the same height, so the lines can be drawn without measuring the page
const ROW = 60;
const GAP = 8;

function Lines({ branches, side, active }: { branches: MapBranch[]; side: "left" | "right"; active: BranchId | null }) {
  const height = branches.length * (ROW + GAP) - GAP;
  return (
    <svg aria-hidden viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className={`app-map-lines app-map-lines-${side} w-full`} style={{ height }}>
      {branches.map((b, i) => {
        const y = ROW / 2 + i * (ROW + GAP);
        const hub = height / 2 + (i - (branches.length - 1) / 2) * 9;
        // Always drawn from the branch towards the app: that's the way the data flows
        const d = side === "left" ? `M0 ${y} C60 ${y} 40 ${hub} 100 ${hub}` : `M100 ${y} C40 ${y} 60 ${hub} 0 ${hub}`;
        const dashed = b.state === "off" || b.state === "unknown";
        return (
          <g key={b.id} className={cn("transition-colors duration-200", active === b.id ? "text-primary" : LINE[b.state])}>
            <path d={d} fill="none" stroke="currentColor" strokeWidth={active === b.id ? 2.5 : 1.5} strokeDasharray={dashed ? "3 5" : undefined} vectorEffect="non-scaling-stroke" />
            {!dashed && b.state !== "info" && (
              <path d={d} fill="none" stroke="currentColor" strokeWidth={4.5} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="app-map-flow" style={{ animationDelay: `${-i * 0.9}s` }} />
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Branch({ branch, onOpen, onActive }: { branch: MapBranch; onOpen: (id: PanelId) => void; onActive: (id: BranchId | null) => void }) {
  const Icon = BRANCH_ICON[branch.id];
  return (
    <li className="app-map-branch relative" style={{ height: ROW }}>
      <button
        type="button"
        onClick={() => onOpen(branch.id)}
        onMouseEnter={() => onActive(branch.id)}
        onMouseLeave={() => onActive(null)}
        onFocus={() => onActive(branch.id)}
        onBlur={() => onActive(null)}
        title={`${branch.value}. ${branch.detail}`}
        className="flex h-full w-full items-center gap-3 rounded-lg border border-border/70 bg-card px-3 text-left transition-colors hover:border-primary/60 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className={cn("h-4 w-4 shrink-0", branch.state === "off" ? "text-muted-foreground/60" : "text-muted-foreground")} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn("truncate text-[13px] font-medium", branch.state === "off" ? "text-muted-foreground" : "text-foreground")}>{branch.label}</span>
            <span className={cn("shrink-0 text-xs font-semibold", STATE_TEXT[branch.state])}>{branch.value}</span>
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{branch.detail}</span>
        </span>
      </button>
      <span aria-hidden className={cn("app-map-dot absolute top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full ring-4 ring-background", DOT[branch.state])} data-side={branch.side} />
    </li>
  );
}

function ScoreRing({ score, letter, state }: { score: number | null; letter: string; state: BranchState }) {
  const r = 44;
  const length = 2 * Math.PI * r;
  const color = score == null ? "text-muted-foreground/40" : score >= 80 ? "text-emerald-500" : score >= 50 ? "text-amber-500" : "text-rose-500";
  return (
    <span className="relative inline-flex h-28 w-28 items-center justify-center">
      <svg aria-hidden viewBox="0 0 100 100" className="absolute inset-0 h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="currentColor" strokeWidth="4" className="text-border" />
        {score != null && score > 0 && (
          <circle cx="50" cy="50" r={r} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(score / 100) * length} ${length}`} className={color} />
        )}
      </svg>
      <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-primary text-3xl font-bold text-primary-foreground">{letter}</span>
      <span aria-hidden className={cn("absolute bottom-3 right-3 h-4 w-4 rounded-full ring-4 ring-card", DOT[state])} />
    </span>
  );
}

function ActivityList({ items, onOpen }: { items: MapActivity[]; onOpen: (id: PanelId) => void }) {
  const tone = { bad: "bg-rose-500", warn: "bg-amber-500", ok: "bg-emerald-500", info: "bg-muted-foreground/60" };
  return (
    <section aria-labelledby="map-activity" className="rounded-lg border border-border/70 bg-card p-4">
      <h2 id="map-activity" className="text-sm font-semibold text-foreground">Recent activity</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Nothing yet. Alerts and finished scans will show up here.</p>
      ) : (
        <ul className="mt-2 grid gap-x-6 md:grid-cols-2">
          {items.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => onOpen(a.branch)} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", tone[a.tone])} />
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

export function AppMap({ data, onOpen }: { data: AppMapData; onOpen: (id: PanelId) => void }) {
  const [active, setActive] = React.useState<BranchId | null>(null);
  const left = data.branches.filter((b) => b.side === "left");
  const right = data.branches.filter((b) => b.side === "right");
  const { app, score, headline } = data;
  const host = app.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const list = (items: MapBranch[], side: "left" | "right", label: string) => (
    <ul aria-label={label} className={`app-map-list app-map-list-${side} flex flex-col`} style={{ gap: GAP }}>
      {items.map((b) => <Branch key={b.id} branch={b} onOpen={onOpen} onActive={setActive} />)}
    </ul>
  );

  return (
    <div className="app-map">
      <div className="app-map-grid">
        <div className="app-map-core flex flex-col items-center">
          <span aria-hidden className="app-map-spacer" />
          <div className="flex w-full flex-col items-center rounded-2xl border border-border bg-card px-4 py-5 text-center">
            <button type="button" onClick={() => onOpen("score")} aria-label={score == null ? "Health score" : `Health score ${score} out of 100. Open details`} className="rounded-full transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ScoreRing score={score} letter={(app.name.trim()[0] || "?").toUpperCase()} state={headline.state} />
            </button>
            <h1 className="mt-3 w-full text-balance break-words text-lg font-bold leading-tight tracking-tight text-foreground">{app.name}</h1>
            <a href={app.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <span className="truncate">{host}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
            <p className={cn("mt-3 text-sm font-semibold", headline.state === "ok" ? "text-emerald-600 dark:text-emerald-400" : STATE_TEXT[headline.state])}>{headline.text}</p>
            {score != null && <p className="mt-0.5 text-xs text-muted-foreground">Health score {score}/100</p>}
          </div>
          <span aria-hidden className="app-map-spacer app-map-stem" />
        </div>
        {list(left, "left", "How the app is running")}
        {list(right, "right", "Alerts, security and setup")}
        <Lines branches={left} side="left" active={active} />
        <Lines branches={right} side="right" active={active} />
      </div>
      <ActivityList items={data.activity} onOpen={onOpen} />
    </div>
  );
}

export function AppMapSkeleton() {
  const rows = (side: "left" | "right") => (
    <div className={`app-map-list app-map-list-${side} flex flex-col`} style={{ gap: GAP }}>
      {Array.from({ length: 7 }, (_, i) => <div key={i} className="animate-pulse rounded-lg bg-card" style={{ height: ROW }} />)}
    </div>
  );
  return (
    <div className="app-map" role="status" aria-label="Loading your app">
      <div className="app-map-grid">
        <div className="app-map-core flex flex-col justify-center"><div className="h-60 w-full animate-pulse rounded-2xl bg-card" /></div>
        {rows("left")}
        {rows("right")}
      </div>
    </div>
  );
}
