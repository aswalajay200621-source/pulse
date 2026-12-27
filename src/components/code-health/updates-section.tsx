"use client";

import * as React from "react";
import type { AppMapData } from "@/app/actions/app-map";
import { timeAgo } from "@/components/bounties/shared";
import { FixButton } from "@/components/shared/fix-button";
import { Fold, List, Note, Point, Row, Section, dateTime, type Tone } from "@/components/shared/panel";

const VERDICT: Record<string, { value: string; tone: Tone }> = {
  checking: { value: "Watching", tone: "off" },
  safe: { value: "Safe", tone: "ok" },
  look: { value: "Check it", tone: "warn" },
  broken: { value: "Go back", tone: "bad" },
  replaced: { value: "Replaced by a newer one", tone: "off" },
};

/** "Did my last update break something?" */
export function UpdatesSection({ data }: { data: AppMapData }) {
  const { updates, app } = data;
  if (!updates) return <Note>We couldn&apos;t load your updates. Refresh to try again.</Note>;
  const list = updates.filter((u) => u.verdict !== "first");
  return (
    <Section
      title="Did your last update break something?"
      hint={
        !updates.length
          ? "Pulse hasn't been able to tell versions of your site apart yet. This works for apps built with tools like Next.js or Vite, once the next check has run."
          : list.length
            ? "After each update, Pulse watches your site, backend, login and errors for 30 minutes."
            : "Pulse knows your current version. When you put a new one live, it watches your site, backend, login and errors for 30 minutes and tells you here."
      }
    >
      {list.length > 0 && (
        <List>
          {list.map((u) => {
            const v = VERDICT[u.verdict] ?? VERDICT.checking;
            const note = u.verdict === "checking" ? "Pulse decides 30 minutes after it saw the update" : u.verdict === "safe" ? "Nothing broke in the 30 minutes after it" : u.reasons.join(". ") || undefined;
            if (u.verdict !== "broken" && u.verdict !== "look") return <Row key={u.id} tone={v.tone} title={`Updated ${timeAgo(u.detected_at)}`} note={note} value={v.value} />;
            return (
              <Fold key={u.id} tone={v.tone} title={`Updated ${timeAgo(u.detected_at)}`} note={note} value={v.value} defaultOpen={u === list[0]}>
                {u.verdict === "broken" && (
                  <Point title="How to go back">Open your hosting provider, find the list of deployments, and choose the one before {dateTime(u.detected_at)}. On Vercel: Deployments, then the three dots, then Instant Rollback.</Point>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <FixButton
                    fix={{
                      appName: app.name,
                      appUrl: app.url,
                      problem: `After the update around ${dateTime(u.detected_at)}: ${u.reasons.join(". ")}`,
                      meaning: "The latest change to the code probably caused this. It could also be a coincidence.",
                      change: "Look at what changed in the last commits, find the change that caused this, and correct it. If you can't find it quickly, tell me how to go back to the version before.",
                    }}
                  />
                </div>
              </Fold>
            );
          })}
        </List>
      )}
    </Section>
  );
}
