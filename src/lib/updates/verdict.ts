/** Decides if an update broke something. No database access here, so it can be tested alone. */
export type UpdateVerdict = "first" | "checking" | "safe" | "look" | "broken" | "replaced";

export interface UpdateEvidence {
  /** Outages of the website that began around or after the update */
  siteWentDown: boolean;
  /** Newest first. Before = the last few checks before the update. */
  backend: { before: boolean[]; after: boolean[] };
  login: { before: boolean[]; after: boolean[] };
  newErrors: number;
  minutesSince: number;
}

/** How long Pulse watches an update before calling it safe. */
export const WATCH_MINUTES = 30;
/** Pulse looks every 5 to 10 minutes, so an update can be this much older than the moment it was seen. */
export const SEEN_LATE_MS = 10 * 60_000;

/** Null means: keep watching. */
export function judgeUpdate(e: UpdateEvidence): { verdict: "safe" | "look" | "broken"; reasons: string[] } | null {
  const broken: string[] = [];
  const look: string[] = [];
  // Something that was already broken before the update isn't the update's fault
  const wasFine = (checks: boolean[]) => checks.some(Boolean);

  if (e.siteWentDown) broken.push("Your site went down");
  if (wasFine(e.backend.before) && e.backend.after[0] === false) {
    if (e.backend.after[1] === false) broken.push("Your backend or database stopped working");
    else look.push("Your backend failed its latest check");
  }
  if (wasFine(e.login.before) && e.login.after[0] === false) {
    if (e.login.after[1] === false) broken.push("The test login stopped working");
    else look.push("The test login failed");
  }
  if (e.newErrors > 0) look.push(e.newErrors === 1 ? "1 new error appeared" : `${e.newErrors} new errors appeared`);

  if (broken.length) return { verdict: "broken", reasons: [...broken, ...look] };
  if (e.minutesSince < WATCH_MINUTES) return null;
  return look.length ? { verdict: "look", reasons: look } : { verdict: "safe", reasons: [] };
}
