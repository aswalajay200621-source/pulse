/** Turns separate outages, failed logins and errors into one story. No database access here. */
export interface StoryIncident {
  kind: "site" | "backend";
  startedAt: string;
  endedAt: string | null;
  reason: string | null;
}
export interface Story {
  startedAt: string;
  /** null while something is still broken */
  endedAt: string | null;
  /** In the order they happened, the first one is where it began */
  parts: (StoryIncident & { what: string })[];
  errors: number;
  loginFailed: boolean;
  /** The app was updated shortly before it began */
  afterUpdate: boolean;
}

/** Outages this close together are one story. */
const GAP_MS = 15 * 60_000;
/** A finished story stays on the page this long. */
const SHOW_MS = 24 * 60 * 60_000;

function what(i: StoryIncident): string {
  if (/database is (?:probably )?paused or down/i.test(i.reason ?? "")) return i.reason!.match(/probably/i) ? "database probably went down" : "database went down";
  return i.kind === "site" ? "site went down" : "backend stopped working";
}

/** The latest outage, or null when there is none worth showing. */
export function buildStory(incidents: StoryIncident[], nowMs: number): Omit<Story, "errors" | "loginFailed" | "afterUpdate"> | null {
  const t = (at: string) => new Date(at).getTime();
  const end = (i: StoryIncident) => (i.endedAt ? t(i.endedAt) : Infinity);
  const sorted = [...incidents].sort((a, b) => t(a.startedAt) - t(b.startedAt));
  const groups: StoryIncident[][] = [];
  let until = -Infinity;
  for (const i of sorted) {
    if (groups.length && t(i.startedAt) <= until + GAP_MS) groups[groups.length - 1].push(i);
    else groups.push([i]);
    until = groups[groups.length - 1].length === 1 ? end(i) : Math.max(until, end(i));
  }
  const last = groups[groups.length - 1];
  if (!last || until < nowMs - SHOW_MS) return null;
  return {
    startedAt: last[0].startedAt,
    endedAt: until === Infinity ? null : new Date(until).toISOString(),
    parts: last.map((i) => ({ ...i, what: what(i) })),
  };
}

export function duration(fromIso: string, toMs: number): string {
  const m = Math.max(1, Math.round((toMs - new Date(fromIso).getTime()) / 60_000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return m < 60 ? unit(m, "minute") : m < 2880 ? unit(Math.round(m / 60), "hour") : unit(Math.round(m / 1440), "day");
}

/** "Your database went down at 2:10 PM. After that, the test login failed and 14 errors appeared." */
export function storyText(story: Story, when: (iso: string) => string, nowMs: number): string {
  const first = story.parts[0];
  const later = [
    ...[...new Set(story.parts.slice(1).map((p) => p.what))].filter((w) => w !== first.what).map((w) => `your ${w} too`),
    story.loginFailed ? "the test login failed" : "",
    story.errors ? `${story.errors} ${story.errors === 1 ? "error" : "errors"} appeared` : "",
  ].filter(Boolean);
  const list = later.length > 1 ? `${later.slice(0, -1).join(", ")} and ${later[later.length - 1]}` : later[0];
  return [
    `Your ${first.what} ${when(story.startedAt)}.`,
    story.afterUpdate ? "Your app was updated shortly before that." : "",
    list ? `After that, ${list}.` : "",
    story.endedAt ? `Everything was working again after ${duration(story.startedAt, new Date(story.endedAt).getTime())}.` : `It still isn't working, ${duration(story.startedAt, nowMs)} later.`,
  ].filter(Boolean).join(" ");
}
