"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { timeAgo } from "@/components/bounties/shared";
import type { AppMapData } from "@/app/actions/app-map";
import { vitality, type BranchId, type BranchState, type MapActivity, type MapBranch } from "@/lib/app-map";

export type PanelId = BranchId | "score" | "start" | "story";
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
/** On the map, half broken is red too, with a bright orange dot. Fully broken is all red, and cut off. */
const BRANCH_DOT: Record<BranchState, string> = { ...DOT, warn: "bg-orange-500 dark:bg-orange-400" };
const BRANCH_VALUE: Record<BranchState, string> = { ...VALUE, warn: VALUE.bad };
export const STATE_TEXT: Record<BranchState, string> = { ...BRANCH_VALUE, ok: "text-foreground", info: "text-foreground" };
const TONE: Record<MapActivity["tone"], string> = { bad: DOT.bad, warn: DOT.warn, ok: DOT.ok, info: DOT.info };

// Worst first on each side, so what needs attention is always at the top
const RANK: Record<BranchState, number> = { bad: 0, warn: 1, unknown: 2, ok: 3, info: 4, off: 4 };
const isQuiet = (state: BranchState) => state === "off" || state === "info" || state === "unknown";
// A branch that couldn't load counts as failing here: hiding it would look like good news
const isFailing = (b: MapBranch) => b.state === "bad" || b.state === "warn" || b.state === "unknown";

// Fixed sizes, so the lines can be drawn without measuring the page. LINE_W matches the grid in globals.css.
const ROW = 40;
const LINE_W = 120;

/** How far a row's dot is pushed out, which bends the column of dots around the app. */
function bend(index: number, count: number): number {
  const mid = (count - 1) / 2;
  return mid === 0 ? 18 : Math.round(18 * (1 - ((index - mid) / mid) ** 2));
}

/** How a branch behaves: living ones feed the app, weak ones trickle, cut ones never reach it, resting ones are still. */
type Life = "alive" | "weak" | "cut" | "rest";
const LIFE: Record<BranchState, Life> = { ok: "alive", warn: "weak", bad: "cut", off: "rest", info: "rest", unknown: "rest" };
const LIFE_COLOR: Record<Life, string> = {
  alive: "text-emerald-500 dark:text-emerald-400",
  weak: "text-orange-500 dark:text-orange-400",
  cut: "text-rose-500 dark:text-rose-400",
  rest: "text-muted-foreground",
};

/** Same timing for a branch's flow and for the app absorbing it. The uneven step keeps branches out of sync. */
function rhythm(life: Life, index: number, side: "left" | "right"): React.CSSProperties {
  const seconds = life === "alive" ? 3.2 : life === "weak" ? 6.4 : 4.2;
  const start = ((index + (side === "right" ? 0.5 : 0)) * 0.618) % 1;
  return { "--flow": `${seconds}s`, "--flow-start": `${(-start * seconds).toFixed(2)}s` } as React.CSSProperties;
}

/** One branch's line, with the light running along it from the branch (start of `d`) to the app (its end). */
function Strand({ d, life, on, style }: { d: string; life: Life; on: boolean; style: React.CSSProperties }) {
  const path = { d, pathLength: 100, fill: "none", stroke: "currentColor" };
  return (
    <g data-life={life} className={LIFE_COLOR[life]} style={style}>
      {life === "cut" ? (
        <>
          <path {...path} strokeWidth={1.5} strokeDasharray="38 200" className={on ? "text-primary" : "opacity-80"} />
          <path {...path} strokeWidth={1} strokeDasharray="0 54 2 3 2 3 2 3 2 3 2 3 2 3 2 3 2 3 2 200" className={on ? "text-primary" : "text-muted-foreground/40"} />
        </>
      ) : (
        <path {...path} strokeWidth={on ? 2 : life === "rest" ? 1 : 1.5} className={cn("transition-colors duration-150", on ? "text-primary" : life === "rest" ? "text-muted-foreground/30" : life === "weak" ? cn(LIFE_COLOR.cut, "opacity-60") : "opacity-40")} />
      )}
      {life !== "rest" && (
        <>
          <path {...path} strokeWidth={9} strokeLinecap="round" className="app-map-flow app-map-flow-glow" />
          <path {...path} strokeWidth={2} strokeLinecap="round" className="app-map-flow app-map-flow-tail" />
          <path {...path} strokeWidth={3} strokeLinecap="round" className="app-map-flow app-map-flow-head" />
        </>
      )}
    </g>
  );
}

function Lines({ branches, side, active }: { branches: MapBranch[]; side: "left" | "right"; active: BranchId | null }) {
  const height = Math.max(branches.length, 1) * ROW;
  return (
    <svg aria-hidden width={LINE_W} height={height} viewBox={`0 0 ${LINE_W} ${height}`} className={`app-map-lines app-map-lines-${side}`}>
      {branches.map((b, i) => {
        const y = ROW / 2 + i * ROW;
        const out = bend(i, branches.length); // the dot's inner edge
        const from = side === "left" ? -out : LINE_W + out;
        const to = side === "left" ? LINE_W : 0;
        const mid = (from + to) / 2;
        const on = active === b.id;
        const life = LIFE[b.state];
        return <Strand key={b.id} life={life} on={on} d={`M${from} ${y} C${mid} ${y} ${mid} ${height / 2} ${to} ${height / 2}`} style={rhythm(life, i, side)} />;
      })}
    </svg>
  );
}

function Branch({ branch, index, count, lit, onHover, onOpen }: {
  branch: MapBranch;
  index: number;
  count: number;
  lit: boolean;
  onHover: (id: BranchId | null) => void;
  onOpen: (id: PanelId) => void;
}) {
  const quiet = isQuiet(branch.state);
  return (
    <li className="app-map-branch" data-side={branch.side} style={{ "--bend": `${bend(index, count)}px` } as React.CSSProperties}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => onOpen(branch.id)}
        onMouseEnter={() => onHover(branch.id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(branch.id)}
        onBlur={() => onHover(null)}
        className={cn("app-map-label flex h-8 min-w-0 max-w-full items-center rounded-md text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", lit && "bg-accent")}
      >
        <span aria-hidden data-life={LIFE[branch.state]} style={rhythm(LIFE[branch.state], index, branch.side)} className={cn("app-map-dot h-2.5 w-2.5 shrink-0 rounded-full transition-shadow", lit ? "bg-primary ring-4 ring-primary/25" : BRANCH_DOT[branch.state])} />
        <span className={cn("truncate", quiet ? "text-muted-foreground" : "font-semibold text-foreground")}>{branch.label}</span>
        {quiet ? (
          <span className="shrink-0 whitespace-pre text-muted-foreground"> · {branch.value}</span>
        ) : (
          <span className={cn("ml-2 shrink-0 font-mono text-xs", BRANCH_VALUE[branch.state])}>{branch.value}</span>
        )}
      </button>
    </li>
  );
}

// Phones: the app is half a circle on the edge of the screen and every branch fans out beside it
const PHONE_ROW = 44;
const RIM = 72; // radius of the half circle
const TAG_W = 26;

/** Where branch `index` of `count` sits: its tag, and where its line meets the app. */
function fan(index: number, count: number) {
  const y = (index - (count - 1) / 2) * PHONE_ROW;
  const t = y / (7 * PHONE_ROW); // -1 to 1 with all 14 branches; fewer stay near the middle
  const angle = t * 1.25;
  return { y, x: Math.round(98 + 44 * Math.sqrt(1 - t * t)), angle, rimX: Math.cos(angle) * RIM, rimY: Math.sin(angle) * RIM };
}

const BARS: Record<BranchState, number> = { ok: 3, warn: 2, bad: 1, off: 0, info: 0, unknown: 0 };

function PhoneMap({ branches, name, score, scoreLabel, beat, alive, onOpen }: {
  branches: MapBranch[];
  name: string;
  score: number | null;
  scoreLabel: string;
  beat: string;
  alive: boolean;
  onOpen: (id: PanelId) => void;
}) {
  const height = Math.max(branches.length * PHONE_ROW, RIM * 2 + 24);
  const mid = height / 2;
  return (
    <section aria-label="Everything Pulse watches" className="app-map-phone" style={{ height }}>
      <svg aria-hidden width={TAG_W + 142} height={height} viewBox={`0 ${-mid} ${TAG_W + 142} ${height}`} className="pointer-events-none absolute left-0 top-0 overflow-visible">
        {branches.map((b, i) => {
          const p = fan(i, branches.length);
          const life = LIFE[b.state];
          const pull = 34;
          return <Strand key={b.id} life={life} on={false} style={rhythm(life, i, "right")} d={`M${p.x} ${p.y} C${p.x - 48} ${p.y} ${p.rimX + Math.cos(p.angle) * pull} ${p.rimY + Math.sin(p.angle) * pull} ${p.rimX} ${p.rimY}`} />;
        })}
      </svg>
      <div className="app-map-half" data-alive={alive} style={{ width: RIM * 2, height: RIM * 2, left: -RIM, top: mid - RIM, "--beat": beat } as React.CSSProperties}>
        <button
          type="button"
          onClick={() => onOpen("score")}
          aria-label={scoreLabel}
          className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-full border border-muted-foreground/30 bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {branches.map((b, i) => {
            const life = LIFE[b.state];
            if (life !== "alive" && life !== "weak") return null;
            return (
              <span key={b.id} aria-hidden className="absolute inset-0" style={{ transform: `rotate(${fan(i, branches.length).angle}rad)` }}>
                <span data-side="right" className={cn("app-map-arrival", LIFE_COLOR[life])} style={rhythm(life, i, "right")} />
              </span>
            );
          })}
          <span className="app-map-heart relative flex h-28 w-28 items-center rounded-full bg-primary pl-14 text-primary-foreground">
            <span className="flex w-12 flex-col items-center">
              <span className="text-2xl font-medium leading-none">{(name.trim()[0] || "?").toUpperCase()}</span>
              {score != null && <span className="mt-1.5 font-mono text-[11px] font-semibold leading-none">{score}/100</span>}
            </span>
          </span>
        </button>
      </div>
      {branches.length ? (
        <ul>
          {branches.map((b, i) => {
            const p = fan(i, branches.length);
            const life = LIFE[b.state];
            const quiet = isQuiet(b.state);
            return (
              <li key={b.id} className="absolute right-0" style={{ left: p.x, top: mid + p.y - PHONE_ROW / 2, height: PHONE_ROW }}>
                <button type="button" aria-haspopup="dialog" onClick={() => onOpen(b.id)} className="flex h-full w-full items-center gap-2.5 rounded-md text-left active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span aria-hidden data-life={life} style={{ ...rhythm(life, i, "right"), width: TAG_W }} className={cn("app-map-dot !mr-0 flex h-3.5 shrink-0 items-center gap-[2px] rounded-[4px] border bg-background p-[2px]", life === "rest" ? "border-muted-foreground/30" : life === "alive" ? "border-emerald-500/60" : life === "weak" ? "border-orange-500/70" : "border-rose-500/70")}>
                    {[0, 1, 2].map((n) => <span key={n} className={cn("h-full flex-1 rounded-[1.5px]", n < BARS[b.state] ? BRANCH_DOT[b.state] : "bg-muted-foreground/15")} />)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-[13px] leading-tight", quiet ? "text-muted-foreground" : "font-semibold text-foreground")}>{b.label}</span>
                    <span className={cn("mt-0.5 block truncate text-[11px] leading-tight", BRANCH_VALUE[b.state])}>{b.value}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="absolute text-[13px] text-muted-foreground" style={{ left: RIM + 28, top: mid - 10 }}>Nothing failing</p>
      )}
    </section>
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
  const { app, score } = data;
  const pick = (side: "left" | "right") =>
    data.branches.filter((b) => b.side === side && (filter === "all" || isFailing(b))).sort((a, b) => RANK[a.state] - RANK[b.state]);
  const left = pick("left");
  const right = pick("right");
  const life = vitality(data.branches);
  // What the app takes in: one arrival for each branch that reaches it
  const arrivals = [...left.map((b, i) => ({ b, i })), ...right.map((b, i) => ({ b, i }))].filter(({ b }) => LIFE[b.state] === "alive" || LIFE[b.state] === "weak");
  const beat = `${(3.4 - life * 1.4).toFixed(2)}s`;
  const scoreLabel = score == null ? "Open health score" : `Health score ${score} out of 100. Open details`;
  const scoreColor = score == null ? "text-muted-foreground" : score >= 80 ? VALUE.ok : score >= 50 ? VALUE.warn : VALUE.bad;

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
              lit={hovered === b.id}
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
      <PhoneMap branches={[...left, ...right].sort((a, b) => RANK[a.state] - RANK[b.state])} name={app.name} score={score} scoreLabel={scoreLabel} beat={beat} alive={life > 0} onOpen={onOpen} />
      <div className="app-map-grid">
        <div className="app-map-core" data-alive={life > 0} style={{ "--beat": beat } as React.CSSProperties}>
          <button
            type="button"
            onClick={() => onOpen("score")}
            aria-label={scoreLabel}
            className="relative flex h-[84px] w-[84px] items-center justify-center overflow-hidden rounded-full border border-muted-foreground/30 bg-card transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {arrivals.map(({ b, i }) => (
              <span key={b.id} aria-hidden data-side={b.side} className={cn("app-map-arrival", LIFE_COLOR[LIFE[b.state]])} style={rhythm(LIFE[b.state], i, b.side)} />
            ))}
            <span className="app-map-heart relative flex h-12 w-12 items-center justify-center rounded-full bg-primary text-xl font-medium text-primary-foreground">{(app.name.trim()[0] || "?").toUpperCase()}</span>
          </button>
          <div className="app-map-name text-center">
            <p className="line-clamp-2 break-words text-[13px] font-semibold leading-tight text-foreground">{app.name}</p>
            <p className={cn("mt-1.5 font-mono text-xs", scoreColor)}>{score == null ? "No score yet" : `Score ${score}/100`}</p>
          </div>
        </div>
        {list(left, "left", "Is it working?")}
        {list(right, "right", "Is it safe and up to date?")}
        <Lines branches={left} side="left" active={hovered} />
        <Lines branches={right} side="right" active={hovered} />
      </div>
      <ActivityList items={data.activity} onOpen={onOpen} />
    </div>
  );
}

export function AppMapSkeleton() {
  const rows = (side: "left" | "right") => (
    <div className={`app-map-list app-map-list-${side}`}>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="app-map-branch" data-side={side} style={{ "--bend": `${bend(i, 7)}px` } as React.CSSProperties}>
          <div className="h-4 w-40 animate-pulse rounded bg-card" />
        </div>
      ))}
    </div>
  );
  return (
    <div className="app-map" role="status" aria-label="Loading your app">
      <div className="app-map-phone" style={{ height: 14 * PHONE_ROW }}>
        <div className="app-map-half animate-pulse rounded-full bg-card" style={{ width: RIM * 2, height: RIM * 2, left: -RIM, top: 7 * PHONE_ROW - RIM }} />
        {Array.from({ length: 14 }, (_, i) => (
          <div key={i} className="absolute h-4 w-32 animate-pulse rounded bg-card" style={{ left: fan(i, 14).x, top: 7 * PHONE_ROW + fan(i, 14).y - 8 }} />
        ))}
      </div>
      <div className="app-map-grid">
        <div className="app-map-core"><div className="h-[84px] w-[84px] animate-pulse rounded-full bg-card" /></div>
        {rows("left")}
        {rows("right")}
      </div>
    </div>
  );
}
