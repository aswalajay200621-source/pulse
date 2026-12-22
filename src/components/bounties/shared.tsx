"use client";

import * as React from "react";
import type { ErrorSnapshot } from "@/app/actions/bounties";
import type { BountyStatus, ClaimStatus } from "@/lib/bounties/rules";

const CURRENCY_SYMBOL: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", INR: "₹" };

export function formatReward(amount: number, currency: string): string {
  return (CURRENCY_SYMBOL[currency] ?? currency + " ") + amount.toLocaleString("en-US");
}

const BOUNTY_STATUS: Record<BountyStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30" },
  assigned: { label: "Fixer picked", cls: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30" },
  submitted: { label: "Fix submitted", cls: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30" },
  completed: { label: "Completed", cls: "bg-muted text-muted-foreground border-border" },
  cancelled: { label: "Cancelled", cls: "bg-muted text-muted-foreground border-border" },
};

const CLAIM_STATUS: Record<ClaimStatus, string> = {
  pending: "Waiting for the owner",
  accepted: "You're picked: work on the fix",
  not_selected: "Not selected",
  withdrawn: "Withdrawn",
  submitted: "Fix submitted, under review",
  approved: "Approved",
  released: "Owner chose another fixer",
};

export function BountyStatusBadge({ status }: { status: BountyStatus }) {
  const s = BOUNTY_STATUS[status];
  return <span className={"inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium " + s.cls}>{s.label}</span>;
}

export function claimStatusLabel(status: ClaimStatus): string {
  return CLAIM_STATUS[status];
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
}

export function SnapshotView({ snapshot }: { snapshot: ErrorSnapshot }) {
  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        <span><b className="text-foreground">{snapshot.countTotal}</b> times total</span>
        <span><b className="text-foreground">{snapshot.count24h}</b> in the last 24h (when posted)</span>
        {snapshot.route && <span>Page: <code>{snapshot.route}</code></span>}
        {snapshot.browsers.length > 0 && <span>Browsers: {snapshot.browsers.join(", ")}</span>}
        {snapshot.environment && <span>Where it runs: {snapshot.environment}</span>}
        {snapshot.symbolicated && <span className="text-emerald-600 dark:text-emerald-400">Source-mapped</span>}
      </div>
      {snapshot.stack && (
        <pre className="text-[10px] font-mono bg-muted/50 rounded p-3 overflow-x-auto whitespace-pre">{snapshot.stack}</pre>
      )}
      {snapshot.breadcrumbs && snapshot.breadcrumbs.length > 0 && (
        <div>
          <p className="font-semibold mb-1">What happened before the error</p>
          <ul className="space-y-0.5 font-mono text-[10px]">
            {snapshot.breadcrumbs.slice(-15).map((c, i) => (
              <li key={i} className={c.level === "error" ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}>
                <span className="inline-block w-20">{c.type}</span>
                {c.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">Personal data and secrets were removed before this was shared.</p>
    </div>
  );
}
