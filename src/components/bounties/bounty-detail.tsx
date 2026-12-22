"use client";

import * as React from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, ExternalLink, Loader2, Mail } from "lucide-react";
import {
  acceptClaim,
  approveFix,
  cancelBounty,
  claimBounty,
  getBounty,
  releaseFixer,
  requestChanges,
  submitFix,
  withdrawClaim,
  type BountyDetail,
  type ClaimView,
} from "@/app/actions/bounties";
import { validateClaimInput, validateSubmission } from "@/lib/bounties/rules";
import { BountyStatusBadge, SnapshotView, claimStatusLabel, formatReward, timeAgo } from "@/components/bounties/shared";

const areaCls = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[90px]";

export function BountyDetailView({ id }: { id: string }) {
  const [data, setData] = React.useState<BountyDetail | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const res = await getBounty(id);
    if (res.success) setData(res.data);
    else setLoadError(res.error);
  }, [id]);

  React.useEffect(() => {
    load();
  }, [load]);

  /** Run an action, show its error, then reload. */
  const run = async (key: string, fn: () => Promise<{ success: boolean; error?: string }>) => {
    setBusy(key);
    setError(null);
    const res = await fn();
    if (!res.success) setError(res.error || "Something went wrong.");
    await load();
    setBusy(null);
    return res.success;
  };

  if (loadError) {
    return (
      <div className="space-y-3">
        <BackLink />
        <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>
      </div>
    );
  }
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const { bounty, role, claims, myClaim, contactEmail } = data;
  const assigned = claims.find((c) => c.id === bounty.assigned_claim_id) ?? null;

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink />

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <CardTitle className="text-lg">{bounty.title}</CardTitle>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <BountyStatusBadge status={bounty.status} />
                {bounty.framework && <span>{bounty.framework}</span>}
                <span>· {bounty.deadline_days}-day deadline</span>
                <span>· posted {timeAgo(bounty.created_at)}</span>
                {bounty.allow_public_credit && <span>· public credit allowed</span>}
              </div>
            </div>
            <span className="text-2xl font-bold shrink-0">{formatReward(bounty.reward_amount, bounty.currency)}</span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm whitespace-pre-wrap">{bounty.description}</p>
          {bounty.error_snapshot && (
            <div className="rounded-lg border border-border/60 p-3">
              <p className="text-sm font-semibold mb-2">Error details</p>
              <SnapshotView snapshot={bounty.error_snapshot} />
            </div>
          )}
        </CardContent>
      </Card>

      {contactEmail && (
        <Card className="border-blue-500/30 bg-blue-500/5">
          <CardContent className="p-3 text-xs flex items-center gap-2">
            <Mail className="h-4 w-4 text-blue-500 shrink-0" />
            <span>
              {role === "owner" ? "Your fixer" : "The owner"}: <a className="underline" href={`mailto:${contactEmail}`}>{contactEmail}</a>.
              Agree on payment directly. PULSE doesn&apos;t handle payments yet.
            </span>
          </CardContent>
        </Card>
      )}

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {role === "owner" && (
        <OwnerPanel
          detail={data}
          assigned={assigned}
          busy={busy}
          onAccept={(cid) => run("accept-" + cid, () => acceptClaim(cid))}
          onApprove={() => run("approve", () => approveFix(bounty.id))}
          onChanges={(note) => run("changes", () => requestChanges(bounty.id, note))}
          onRelease={() => run("release", () => releaseFixer(bounty.id))}
          onCancel={() => run("cancel", () => cancelBounty(bounty.id))}
        />
      )}

      {role !== "owner" && (
        <FixerPanel
          detail={data}
          myClaim={myClaim}
          busy={busy}
          onClaim={(plan, gh) => run("claim", () => claimBounty(bounty.id, plan, gh))}
          onWithdraw={() => myClaim && run("withdraw", () => withdrawClaim(myClaim.id))}
          onSubmit={(url, notes) => (myClaim ? run("submit", () => submitFix(myClaim.id, url, notes)) : Promise.resolve(false))}
        />
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/dashboard/bounties" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4 mr-1" /> Bounties
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Owner
// ---------------------------------------------------------------------------

function OwnerPanel(props: {
  detail: BountyDetail;
  assigned: ClaimView | null;
  busy: string | null;
  onAccept: (claimId: string) => void;
  onApprove: () => void;
  onChanges: (note: string) => Promise<boolean>;
  onRelease: () => void;
  onCancel: () => void;
}) {
  const { detail, assigned, busy } = props;
  const { bounty, claims } = detail;
  const [note, setNote] = React.useState("");
  const [confirmCancel, setConfirmCancel] = React.useState(false);
  const pending = claims.filter((c) => c.status === "pending");

  return (
    <div className="space-y-4">
      {bounty.status === "submitted" && assigned && (
        <Card className="border-amber-500/40">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Review the fix from {assigned.fixerName}</CardTitle>
            <CardDescription className="text-xs">Add the fix to your live app, check the error is gone, then approve.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {assigned.submission_url && (
              <a href={assigned.submission_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 underline break-all">
                {assigned.submission_url} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
            )}
            {assigned.submission_notes && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{assigned.submission_notes}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={props.onApprove} disabled={!!busy}>
                {busy === "approve" && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />} Approve fix
              </Button>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="owner-note" className="text-xs font-semibold">Or ask for changes</label>
              <textarea id="owner-note" className={areaCls} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)}
                placeholder="The error still happens on the cart page…" />
              <Button size="sm" variant="outline" disabled={!!busy || note.trim().length < 5}
                onClick={async () => { if (await props.onChanges(note)) setNote(""); }}>
                Request changes
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {bounty.status === "assigned" && assigned && (
        <Card>
          <CardContent className="p-4 text-sm space-y-1">
            <p><b>{assigned.fixerName}</b> is working on it{assigned.github_username ? ` (GitHub: ${assigned.github_username})` : ""}.</p>
            {assigned.owner_note && <p className="text-xs text-muted-foreground">Your last note: {assigned.owner_note}</p>}
            <p className="text-xs text-muted-foreground">Let them see your code if they need it. They&apos;ll submit a link to the fix here.</p>
          </CardContent>
        </Card>
      )}

      {bounty.status === "completed" && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="p-4 text-sm">Completed. Remember to pay {assigned?.fixerName ?? "the fixer"} as agreed.</CardContent>
        </Card>
      )}

      {bounty.status === "open" && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Claims ({pending.length})</CardTitle>
            <CardDescription className="text-xs">Pick the fixer whose plan you like most.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {pending.length === 0 && <p className="text-xs text-muted-foreground">No claims yet. Fixers will see this bounty in Open bounties.</p>}
            {pending.map((c) => (
              <div key={c.id} className="rounded-lg border border-border/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">{c.fixerName}{c.github_username ? ` · GitHub: ${c.github_username}` : ""}</span>
                  <span className="text-muted-foreground">{timeAgo(c.created_at)}</span>
                </div>
                <p className="text-sm whitespace-pre-wrap">{c.plan}</p>
                <Button size="sm" onClick={() => props.onAccept(c.id)} disabled={!!busy}>
                  {busy === "accept-" + c.id && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />} Pick this fixer
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {(bounty.status === "assigned" || bounty.status === "submitted" || bounty.status === "open") && (
        <div className="flex flex-wrap gap-2">
          {(bounty.status === "assigned" || bounty.status === "submitted") && (
            <Button size="sm" variant="outline" onClick={props.onRelease} disabled={!!busy}>Choose a different fixer</Button>
          )}
          {bounty.status !== "submitted" && (
            confirmCancel ? (
              <>
                <Button size="sm" variant="destructive" onClick={props.onCancel} disabled={!!busy}>Yes, cancel bounty</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(false)}>Keep it</Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(true)}>Cancel bounty</Button>
            )
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fixer / visitor
// ---------------------------------------------------------------------------

function FixerPanel(props: {
  detail: BountyDetail;
  myClaim: BountyDetail["myClaim"];
  busy: string | null;
  onClaim: (plan: string, github: string) => Promise<boolean>;
  onWithdraw: () => void;
  onSubmit: (url: string, notes: string) => Promise<boolean>;
}) {
  const { detail, myClaim, busy } = props;
  const { bounty } = detail;
  const [plan, setPlan] = React.useState("");
  const [github, setGithub] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [localError, setLocalError] = React.useState<string | null>(null);

  if (!myClaim) {
    if (bounty.status !== "open") {
      return <Card><CardContent className="p-4 text-sm text-muted-foreground">This bounty isn&apos;t taking new claims.</CardContent></Card>;
    }
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Claim this bounty</CardTitle>
          <CardDescription className="text-xs">Explain how you&apos;ll fix it. The owner picks one fixer.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="claim-plan" className="text-xs font-semibold">Your plan</label>
            <textarea id="claim-plan" className={areaCls} value={plan} maxLength={3000} onChange={(e) => setPlan(e.target.value)}
              placeholder="The stack points to a null user in checkout.ts. I'll add a guard and a test, and send a PR within 2 days." />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="claim-gh" className="text-xs font-semibold">GitHub username (optional, to see the code and get credit)</label>
            <Input id="claim-gh" value={github} maxLength={39} onChange={(e) => setGithub(e.target.value)} placeholder="octocat" />
          </div>
          {localError && <p className="text-sm text-red-600 dark:text-red-400">{localError}</p>}
          <Button size="sm" disabled={!!busy} onClick={async () => {
            const v = validateClaimInput(plan, github);
            if (!v.ok) return setLocalError(v.error);
            setLocalError(null);
            await props.onClaim(plan, github);
          }}>
            {busy === "claim" && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />} Claim bounty
          </Button>
          <p className="text-[11px] text-muted-foreground">Never ask the owner for passwords, API keys or customer data.</p>
        </CardContent>
      </Card>
    );
  }

  const canWithdraw = myClaim.status === "pending" || myClaim.status === "accepted";

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Your claim</CardTitle>
        <CardDescription className="text-xs">{claimStatusLabel(myClaim.status)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="whitespace-pre-wrap text-xs text-muted-foreground">{myClaim.plan}</p>

        {myClaim.status === "accepted" && (
          <div className="space-y-2 rounded-lg border border-border/60 p-3">
            {myClaim.owner_note && (
              <p className="text-xs"><b>Owner asked for changes:</b> {myClaim.owner_note}</p>
            )}
            <label htmlFor="fix-url" className="text-xs font-semibold">Link to your fix (pull request, commit or gist)</label>
            <Input id="fix-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repo/pull/42" />
            <label htmlFor="fix-notes" className="text-xs font-semibold">Notes for the owner (optional)</label>
            <textarea id="fix-notes" className={areaCls} value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)}
              placeholder="Root cause, what I changed, how to test it." />
            {localError && <p className="text-sm text-red-600 dark:text-red-400">{localError}</p>}
            <Button size="sm" disabled={!!busy} onClick={async () => {
              const v = validateSubmission(url, notes);
              if (!v.ok) return setLocalError(v.error);
              setLocalError(null);
              if (await props.onSubmit(url, notes)) { setUrl(""); setNotes(""); }
            }}>
              {busy === "submit" && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />} Submit fix
            </Button>
          </div>
        )}

        {myClaim.status === "submitted" && myClaim.submission_url && (
          <p className="text-xs">Submitted: <a className="underline break-all" href={myClaim.submission_url} target="_blank" rel="noopener noreferrer nofollow">{myClaim.submission_url}</a></p>
        )}
        {myClaim.status === "approved" && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400">The owner approved your fix. Contact them to receive payment.</p>
        )}

        {canWithdraw && (
          <Button size="sm" variant="ghost" onClick={props.onWithdraw} disabled={!!busy}>Withdraw claim</Button>
        )}
      </CardContent>
    </Card>
  );
}
