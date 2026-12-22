"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getApplicationHealthScore, type HealthSnapshotPoint } from "@/app/actions/health-score";
import type { HealthScoreResult } from "@/lib/health-score";
import { List, Note, Panel, Row, Section, TONE_TEXT } from "@/components/shared/panel";
import { cn } from "@/lib/utils";

const BAND = { green: "ok", yellow: "warn", red: "bad" } as const;

function Trend({ points }: { points: HealthSnapshotPoint[] }) {
  if (points.length < 2) return null;
  const width = 160;
  const height = 40;
  const coords = points.map((p, i) => `${((i / (points.length - 1)) * width).toFixed(1)},${(height - (p.score / 100) * (height - 6) - 3).toFixed(1)}`).join(" ");
  return (
    <figure className="text-right">
      <svg role="img" width={width} height={height} className="overflow-visible" aria-label={`The score went from ${points[0].score} to ${points[points.length - 1].score}`}>
        <polyline fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-primary" points={coords} />
      </svg>
      <figcaption className="mt-1 text-xs text-muted-foreground">Over time</figcaption>
    </figure>
  );
}

export function HealthScoreCard({ applicationId }: { applicationId: string }) {
  const [data, setData] = React.useState<(HealthScoreResult & { snapshots: HealthSnapshotPoint[] }) | null | undefined>();

  React.useEffect(() => {
    getApplicationHealthScore(applicationId).then((res) => setData(res.data ?? null));
  }, [applicationId]);

  if (data === undefined) return <Note>Loading...</Note>;
  if (!data) return <Note tone="bad">We couldn&apos;t work out the score. Close this and try again.</Note>;

  return (
    <Panel>
      <div className="flex items-end justify-between gap-6">
        <p>
          <span className={cn("text-5xl font-semibold tracking-tight", TONE_TEXT[BAND[data.band]])}>{data.score}</span>
          <span className="ml-2 text-muted-foreground">out of 100</span>
        </p>
        <Trend points={data.snapshots} />
      </div>
      {data.topFixes.length ? (
        <Section title="Fix these first" hint="They raise the score the most.">
          <List>
            {data.topFixes.map((fix) => (
              <Link key={fix.id} href={fix.href} className="block rounded-sm transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Row title={fix.title} value={`+${fix.pointsRecovered} points`} valueTone="ok">
                  <ArrowRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Row>
              </Link>
            ))}
          </List>
        </Section>
      ) : (
        <Note tone="ok">No problems found in the checks that have run.</Note>
      )}
    </Panel>
  );
}
