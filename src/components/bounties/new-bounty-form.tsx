"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Loader2 } from "lucide-react";
import { createBounty, type ErrorSnapshot } from "@/app/actions/bounties";
import { CURRENCIES, validateBountyInput } from "@/lib/bounties/rules";
import { SnapshotView } from "@/components/bounties/shared";

interface Props {
  apps: { id: string; name: string }[];
  errorGroupId: string | null;
  prefill: { applicationId: string; title: string; snapshot: ErrorSnapshot } | null;
  prefillError: string | null;
}

const selectCls = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const areaCls = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[110px]";

export function NewBountyForm({ apps, errorGroupId, prefill, prefillError }: Props) {
  const router = useRouter();
  const [title, setTitle] = React.useState(prefill ? prefill.title.slice(0, 150) : "");
  const [description, setDescription] = React.useState("");
  const [reward, setReward] = React.useState("50");
  const [currency, setCurrency] = React.useState<string>("USD");
  const [deadline, setDeadline] = React.useState("7");
  const [framework, setFramework] = React.useState("");
  const [appId, setAppId] = React.useState(prefill?.applicationId ?? "");
  const [includeStack, setIncludeStack] = React.useState(true);
  const [includeCrumbs, setIncludeCrumbs] = React.useState(true);
  const [publicCredit, setPublicCredit] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const preview: ErrorSnapshot | null = prefill
    ? { ...prefill.snapshot, stack: includeStack ? prefill.snapshot.stack : null, breadcrumbs: includeCrumbs ? prefill.snapshot.breadcrumbs : null }
    : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const input = {
      title,
      description,
      rewardAmount: Number(reward),
      currency,
      deadlineDays: Number(deadline),
      framework,
    };
    const v = validateBountyInput(input);
    if (!v.ok) return setError(v.error);
    setBusy(true);
    const res = await createBounty({
      ...input,
      errorGroupId,
      applicationId: errorGroupId ? null : appId || null,
      includeStack,
      includeBreadcrumbs: includeCrumbs,
      allowPublicCredit: publicCredit,
    });
    setBusy(false);
    if (!res.success) return setError(res.error);
    router.push(`/dashboard/bounties/${res.data.id}`);
  };

  return (
    <div className="max-w-3xl space-y-4">
      <Link href="/dashboard/bounties" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4 mr-1" /> Bounties
      </Link>
      <Card>
        <CardHeader>
          <CardTitle>Post a bounty</CardTitle>
          <CardDescription>
            Describe the problem and offer a fixed reward. Fixers claim it with a plan, you pick one, and you approve the fix.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {prefillError && <p className="mb-3 text-sm text-red-600 dark:text-red-400">{prefillError}</p>}
          <form onSubmit={submit} className="space-y-4">
            <Field label="Title" htmlFor="b-title">
              <Input id="b-title" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} placeholder="Checkout page crashes on Safari" />
            </Field>

            <Field label="What's wrong, and what have you tried?" htmlFor="b-desc">
              <textarea id="b-desc" className={areaCls} value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)}
                placeholder="When users click Pay on Safari, the page goes blank. Started after release 1.4. I tried..." />
            </Field>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Field label="Reward" htmlFor="b-reward">
                <Input id="b-reward" type="number" min={1} max={100000} step={1} value={reward} onChange={(e) => setReward(e.target.value)} />
              </Field>
              <Field label="Currency" htmlFor="b-cur">
                <select id="b-cur" className={selectCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Deadline (days)" htmlFor="b-dl">
                <Input id="b-dl" type="number" min={1} max={60} step={1} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
              </Field>
              <Field label="Framework" htmlFor="b-fw">
                <Input id="b-fw" value={framework} maxLength={40} onChange={(e) => setFramework(e.target.value)} placeholder="Next.js 15" />
              </Field>
            </div>

            {!errorGroupId && apps.length > 0 && (
              <Field label="Application (optional, for in-app alerts)" htmlFor="b-app">
                <select id="b-app" className={selectCls} value={appId} onChange={(e) => setAppId(e.target.value)}>
                  <option value="">None</option>
                  {apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
            )}

            {preview && (
              <div className="rounded-lg border border-border/60 p-3 space-y-3">
                <p className="text-sm font-semibold">Error details fixers will see</p>
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={includeStack} onChange={(e) => setIncludeStack(e.target.checked)} /> Error details for the developer
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={includeCrumbs} onChange={(e) => setIncludeCrumbs(e.target.checked)} /> Breadcrumbs
                  </label>
                </div>
                <SnapshotView snapshot={preview} />
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input type="checkbox" className="mt-0.5" checked={publicCredit} onChange={(e) => setPublicCredit(e.target.checked)} />
              <span>Let the fixer show this fix publicly (their profile, and GitHub if your code is public).</span>
            </label>

            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />} Post bounty
              </Button>
              <Link href="/dashboard/bounties"><Button type="button" variant="ghost">Cancel</Button></Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-xs font-semibold">{label}</label>
      {children}
    </div>
  );
}
