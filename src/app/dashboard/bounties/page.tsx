"use client";

import * as React from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { HandCoins, Plus } from "lucide-react";
import {
  listMyBounties,
  listMyClaims,
  listOpenBounties,
  type BountyRecord,
  type ClaimRecord,
} from "@/app/actions/bounties";
import { BountyStatusBadge, claimStatusLabel, formatReward, timeAgo } from "@/components/bounties/shared";

type Tab = "open" | "mine" | "claims";

export default function BountiesPage() {
  const [tab, setTab] = React.useState<Tab>("open");
  const [open, setOpen] = React.useState<BountyRecord[] | null>(null);
  const [mine, setMine] = React.useState<BountyRecord[] | null>(null);
  const [claims, setClaims] = React.useState<{ claim: ClaimRecord; bounty: BountyRecord }[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    (async () => {
      const [o, m, c] = await Promise.all([listOpenBounties(), listMyBounties(), listMyClaims()]);
      if (!o.success) setError(o.error);
      setOpen(o.success ? o.data : []);
      setMine(m.success ? m.data : []);
      setClaims(c.success ? c.data : []);
    })();
  }, []);

  const tabs: { id: Tab; label: string; count: number | null }[] = [
    { id: "open", label: "Open bounties", count: open?.length ?? null },
    { id: "mine", label: "My bounties", count: mine?.length ?? null },
    { id: "claims", label: "My claims", count: claims?.length ?? null },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <HandCoins className="h-6 w-6 text-primary" /> Bounties
          </h1>
          <p className="text-sm text-muted-foreground">
            Stuck on an error? Post a reward. Good at fixing bugs? Claim one and get paid.
          </p>
        </div>
        <Link href="/dashboard/bounties/new">
          <Button size="sm"><Plus className="h-4 w-4 mr-1" /> Post a bounty</Button>
        </Link>
      </div>

      <Card className="border-amber-500/30 bg-amber-500/5">
        <CardContent className="p-3 text-xs text-muted-foreground">
          <b className="text-foreground">Beta:</b> PULSE doesn&apos;t handle payments yet. When the owner picks a fixer, both
          see each other&apos;s email to agree on payment. Never share passwords, API keys or customer data.
        </CardContent>
      </Card>

      <div className="flex gap-1 border-b border-border">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={
              "px-3 py-2 text-sm -mb-px border-b-2 " +
              (tab === t.id ? "border-primary text-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            {t.label}{t.count !== null ? ` (${t.count})` : ""}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {tab === "open" && <BountyList items={open} empty="No open bounties right now." />}
      {tab === "mine" && <BountyList items={mine} empty="You haven't posted a bounty yet. Post one from any error, or with the button above." />}
      {tab === "claims" && (
        claims === null ? <Loading /> : claims.length === 0 ? (
          <Empty text="You haven't claimed a bounty yet. Browse Open bounties." />
        ) : (
          <div className="space-y-3">
            {claims.map(({ claim, bounty }) => (
              <Link key={claim.id} href={`/dashboard/bounties/${bounty.id}`} className="block">
                <Card className="hover:border-primary/40 transition-colors">
                  <CardContent className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{bounty.title}</p>
                      <p className="text-xs text-muted-foreground">{claimStatusLabel(claim.status)}</p>
                    </div>
                    <span className="text-sm font-semibold shrink-0">{formatReward(bounty.reward_amount, bounty.currency)}</span>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )
      )}
    </div>
  );
}

function BountyList({ items, empty }: { items: BountyRecord[] | null; empty: string }) {
  if (items === null) return <Loading />;
  if (items.length === 0) return <Empty text={empty} />;
  return (
    <div className="space-y-3">
      {items.map((b) => (
        <Link key={b.id} href={`/dashboard/bounties/${b.id}`} className="block">
          <Card className="hover:border-primary/40 transition-colors">
            <CardHeader className="pb-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="text-sm font-semibold truncate">{b.title}</CardTitle>
                  <CardDescription className="text-xs line-clamp-2">{b.description}</CardDescription>
                </div>
                <span className="text-base font-bold shrink-0">{formatReward(b.reward_amount, b.currency)}</span>
              </div>
            </CardHeader>
            <CardContent className="pt-0 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <BountyStatusBadge status={b.status} />
              {b.framework && <span>{b.framework}</span>}
              {b.error_snapshot && <span>· seen {b.error_snapshot.countTotal}×</span>}
              <span>· {b.deadline_days}-day deadline</span>
              <span>· posted {timeAgo(b.created_at)}</span>
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}

function Loading() {
  return <p className="text-sm text-muted-foreground">Loading…</p>;
}

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground py-6 text-center">{text}</p>;
}
