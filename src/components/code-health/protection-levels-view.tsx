"use client";

import * as React from "react";
import Link from "next/link";
import { getProtectionLevels, type ProtectionLevelsResponse } from "@/app/actions/protection";
import { FlowCheckSection } from "@/components/code-health/flow-check-section";
import { Fold, List, Note, Panel, Point, Section, type Tone } from "@/components/shared/panel";
import { cn } from "@/lib/utils";

const STATUS: Record<string, { value: string; tone: Tone }> = {
  connected: { value: "On", tone: "ok" },
  needs_attention: { value: "Needs attention", tone: "warn" },
  not_connected: { value: "Off", tone: "off" },
};

export function ProtectionLevelsView({ applicationId }: { applicationId: string }) {
  const [data, setData] = React.useState<ProtectionLevelsResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const res = await getProtectionLevels(applicationId);
    if (res.data) setData(res.data);
    setError(res.data ? null : res.error || "We couldn't load the protection levels.");
  }, [applicationId]);

  React.useEffect(() => {
    load();
  }, [load]);

  if (error) return <Note tone="bad">{error}</Note>;
  if (!data) return <Note>Loading...</Note>;

  return (
    <Panel>
      <Section title={`${data.connectedCount} of ${data.levels.length} levels are on`} hint="Each level lets Pulse catch more. Only the first one is required.">
        <div aria-hidden className="flex gap-1.5">
          {data.levels.map((l) => (
            <span key={l.level} className={cn("h-1.5 flex-1 rounded-full", l.status === "connected" ? "bg-emerald-500" : l.status === "needs_attention" ? "bg-amber-400" : "bg-muted-foreground/25")} />
          ))}
        </div>
      </Section>

      <List>
        {data.levels.map((l) => (
          <Fold key={l.level} {...(STATUS[l.status] ?? STATUS.not_connected)} title={`${l.level}. ${l.title}`} note={l.statusReason || undefined}>
            <Point title="What Pulse can catch">{l.detects}</Point>
            <Point title="What you give Pulse">{l.youGive}</Point>
            <Point title={l.safeLabel}>{l.safeBecause}</Point>
            <Point title="What it still can't see">{l.cantSee}</Point>
            {l.ctaTab ? (
              <Link href={`/dashboard/applications/${data.applicationId}?tab=${l.ctaTab}`} className="inline-flex h-8 items-center rounded-md border border-border px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {l.ctaLabel}
              </Link>
            ) : (
              <FlowCheckSection applicationId={data.applicationId} domainVerified={data.domainVerified} onChanged={load} />
            )}
          </Fold>
        ))}
      </List>

      <List>
        <Fold title="What Pulse can't find">
          <Note>
            Mistakes in how your app works (for example, one user seeing another user&apos;s data), bugs in code nobody has used yet, and problems in services you haven&apos;t connected. A person has to test for those.{" "}
            <Link href="/dashboard/experts" className="text-foreground underline underline-offset-4">Find a person to test your app</Link>
          </Note>
        </Fold>
        <Fold title="What Pulse will never ask you for">
          <ul className="list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-muted-foreground">
            <li>Passwords or admin logins for your app, hosting, Google or GitHub</li>
            <li>Database passwords or admin keys</li>
            <li>Payment secret keys</li>
            <li>Any key that can change or delete things</li>
            <li>Customer data</li>
          </ul>
        </Fold>
      </List>
    </Panel>
  );
}
