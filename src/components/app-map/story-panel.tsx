"use client";

import * as React from "react";
import type { AppMapData } from "@/app/actions/app-map";
import { FixButton } from "@/components/shared/fix-button";
import { List, Note, Panel, Row, Section, dateTime } from "@/components/shared/panel";
import type { FixProblem } from "@/lib/fix-prompt";
import { plainMessage } from "@/lib/plain-words";
import { storyText, type Story } from "@/lib/story";

const clock = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `at ${time}` : `on ${d.toLocaleDateString([], { month: "short", day: "numeric" })} at ${time}`;
};
export const tellStory = (story: Story) => storyText(story, clock, Date.now());

export function storyFix(data: AppMapData): FixProblem | null {
  const story = data.story;
  if (!story) return null;
  const latest = data.branches.find((b) => b.id === (story.parts[0].kind === "site" ? "monitoring" : "health-check"));
  return {
    appName: data.app.name,
    appUrl: data.app.url,
    problem: tellStory(story),
    meaning: story.afterUpdate ? "The app was updated shortly before it broke, so look at the latest change first." : null,
    evidence: [
      ...story.parts.map((p) => ({ label: `Your ${p.what}`, text: p.reason })),
      { label: "Latest check", text: latest ? `${latest.value}. ${latest.detail}` : null },
    ],
  };
}

export function StoryPanel({ data }: { data: AppMapData }) {
  const story = data.story;
  const fix = storyFix(data);
  if (!story || !fix) return <Note>Nothing has broken in the last 24 hours.</Note>;
  const over = story.endedAt != null;
  return (
    <Panel>
      <Section title={over ? "It's working again" : "Something is broken"} hint={tellStory(story)}>
        <div className="flex flex-wrap items-center gap-3"><FixButton fix={fix} variant={over ? "outline" : "default"} /></div>
      </Section>
      <Section title="Step by step">
        <List>
          {story.afterUpdate && <Row tone="warn" title="Your app was updated" note="Shortly before the problem began" />}
          {story.parts.map((p) => (
            <Row key={p.kind + p.startedAt} tone={p.endedAt ? "off" : "bad"} title={`Your ${p.what}`} note={p.reason ? plainMessage(p.reason) : undefined} value={dateTime(p.startedAt)} valueTone="off" />
          ))}
          {story.loginFailed && <Row tone="bad" title="The test login failed" note="People may not have been able to sign in" />}
          {story.errors > 0 && <Row tone="warn" title={`${story.errors} ${story.errors === 1 ? "error" : "errors"} appeared`} note="Seen by people using your app during this time" />}
          {over && <Row tone="ok" title="Everything was working again" value={dateTime(story.endedAt!)} valueTone="off" />}
        </List>
      </Section>
    </Panel>
  );
}
