/**
 * Everyday wording for things that are technical underneath. One place, so the pages, map,
 * alerts, emails and Slack messages all say the same thing. No imports: safe to use anywhere.
 */

/** What a web server's status code means, without the number. */
export function explainStatusCode(code: number): string {
  if (code >= 200 && code < 300) return "Answered normally";
  if (code >= 300 && code < 400) return "Sent us to a different address";
  switch (code) {
    case 401:
    case 403: return "The site refused to let us in";
    case 404: return "Page not found";
    case 408:
    case 504: return "The server took too long to answer";
    case 429: return "Too many visits at once, so the site turned us away";
    case 500: return "Something broke on the server";
    case 502: return "The app isn't answering. It may be switched off";
    case 503: return "The server is paused, overloaded or being updated";
  }
  return code >= 500 ? "Something went wrong on the server" : "The site answered with an error";
}

/** The same, keeping the number for whoever has to fix it: "Page not found (code 404)". */
export function describeStatusCode(code: number): string {
  return `${explainStatusCode(code)} (code ${code})`;
}

const SEVERITY: Record<string, string> = { critical: "Urgent", high: "Serious", medium: "Moderate", low: "Minor", informational: "Good to know" };

export function severityLabel(severity: string): string {
  return SEVERITY[severity.toLowerCase()] ?? severity;
}

/** "2 urgent, 1 serious", worst first. Zeros are left out. */
export function severityCounts(counts: Partial<Record<"critical" | "high" | "medium" | "low", number>>): string {
  return (["critical", "high", "medium", "low"] as const)
    .filter((k) => counts[k])
    .map((k) => `${counts[k]} ${SEVERITY[k].toLowerCase()}`)
    .join(", ");
}

const code = (_: string, n: string) => describeStatusCode(Number(n));

/** Messages saved before the wording was simplified, so old alerts and checks read well too. */
const OLD_MESSAGES: [RegExp, string | ((...m: string[]) => string)][] = [
  [/Page not found \((404)\)/g, code],
  [/(?:Server error|Site returned an error) \((\d{3})\)/g, code],
  [/Your backend or database isn't responding \(health route returned 404 or HTML\)/g, "Pulse couldn't find your backend check page. The address may be wrong, or the page isn't live yet"],
  [/Could not connect to health endpoint/g, "Pulse couldn't reach your backend"],
  [/^Redirect \(\d+\) missing Location header\.?$/, "The site tried to send us to another page, but didn't say which one"],
  [/^Exceeded maximum redirect limit \(\d+\)\.?$/, "The site kept sending us from page to page and never loaded"],
  [/^Invalid redirect Location URL\.?$/, "The site tried to send us to an address that doesn't work"],
  [/^Pulse checked your app twice \(30 seconds apart\) and it failed both times: (.*?)\.?$/, "Pulse checked twice in a row and it failed both times. Reason: $1."],
  [/^New error group detected$/, "New error in your app"],
  [/^A new type of error was first seen in your application\.$/, "Someone using your app hit an error Pulse hasn't seen before."],
  [/^Error spike: (\d+) occurrences in 24h$/, "An error happened $1 times in 24 hours"],
  [/^An error group has occurred (\d+) times in the last 24 hours\.$/, "The same error happened $1 times in the last 24 hours."],
  [/^A previously resolved error \("(.*)"\) happened again\.$/, 'You marked "$1" as fixed, but it happened again.'],
  [/^(.*) health check failing$/, "$1: backend or database not working"],
  [/^(.*) health check recovered$/, "$1: backend and database are working again"],
  [/^Health endpoint \S+ is now returning healthy status\.$/, "Pulse checked your backend and database and got a normal answer."],
  [/^Health endpoint \S+ has failed (\d+) consecutive checks\. Last error: (.*?)\.?$/, "The backend check failed $1 times in a row. Reason: $2."],
  [/^Heartbeat missed: (.*)$/, "Scheduled job didn't run: $1"],
  [/^Heartbeat is back: (.*)$/, "Scheduled job is running again: $1"],
  [/^"(.*)" should ping every (.*), but the last ping was (.*) ago\. Check that the job is still running\.$/, '"$1" should run every $2, but Pulse last heard from it $3 ago. Check that it is still running.'],
  [/^"(.*)" is pinging again(?: after (.*) without a ping)?\.$/, (_, name, gap) => `"${name}" is running again${gap ? ` after ${gap} of silence` : ""}.`],
  [/^(\d+) critical, (\d+) high, (\d+) medium, (\d+) low severity findings\.$/, (_, c, h, m, l) => `${severityCounts({ critical: +c, high: +h, medium: +m, low: +l })}. Open Security to see how to fix each one.`],
  [/expected HTTP \d+ but got (\d{3})/g, (_, n) => explainStatusCode(Number(n)).toLowerCase() + ` (code ${n})`],
  [/^Build failed on (.*)$/, "The latest version of $1 couldn't be built"],
  [/^Build recovered on (.*)$/, "$1 is building normally again"],
  [/^Deploy failed on (.*)$/, "The latest version of $1 didn't go live"],
  [/^The latest workflow run concluded with "[^"]*"\. ?/, "GitHub reported a problem with your latest code change. "],
  [/^The latest workflow run succeeded\.$/, "GitHub finished your latest code change without problems."],
  // Weekly reports: the level number in older ones was wrong, so it is left out
  [/^(.*): Protection level \d of 6 — Next best step: Level \d \((.*)\)\.$/, "To protect $1 better: $2."],
  [/^.*: Protection level \d of 6\.$/, ""],
  [/^All monitored systems look healthy\. Continue regular weekly reviews\.$/, "Everything looks good. Nothing to do this week."],
  [/^The latest deployment state is "[^"]*"\. ?/, "Your visitors may still be seeing the previous version. "],
];

/** Rewrites one saved message in plain words. Text it doesn't recognise comes back unchanged. */
export function plainMessage(text: string): string {
  let out = text;
  for (const [pattern, to] of OLD_MESSAGES) out = typeof to === "string" ? out.replace(pattern, to) : out.replace(pattern, to);
  return out;
}

const ERRORS: [RegExp, string][] = [
  [/chunkloaderror|loading (css )?chunk|dynamically imported module/i, "Part of the page didn't load. This often happens right after an update, and refreshing usually fixes it."],
  [/failed to fetch|networkerror|load failed|network request failed|err_network|econnrefused|enotfound|fetch failed/i, "The app couldn't reach a server it needs. The server may be down, or the visitor lost their connection."],
  [/timed? ?out|etimedout|aborterror/i, "Something took too long, so the app gave up waiting."],
  [/cannot read propert|(undefined|null) is not an object|of (undefined|null)|nonetype/i, "The app expected some information, but it was missing."],
  [/is not a function|is not defined|has no attribute|undefined (function|variable|method)/i, "The code uses something that doesn't exist. This is usually a typing mistake or a missing piece."],
  [/unexpected token|unexpected end of json|is not valid json|jsondecodeerror/i, "The app got an answer it couldn't read, often an error page instead of data."],
  [/quotaexceeded|out of memory|heap/i, "The app ran out of space or memory."],
  [/hydrat/i, "The page looked different on the server and in the browser. It usually still works, but may flicker."],
  [/unauthori[sz]ed|forbidden|jwt|permission denied/i, "Someone was refused access. Their login may have expired."],  [/^referenceerror/i, "The code uses something that doesn't exist. This is usually a typing mistake or a missing piece."],
  [/^syntaxerror/i, "There is a mistake in the code, so the browser couldn't run it."],
  [/^rangeerror|maximum call stack/i, "The code got stuck repeating itself, or used a number that is out of range."],
  [/^typeerror/i, "The code tried to do something that isn't possible with the information it had."],
  [/duplicate key|violates|constraint|syntax error at or near|relation .* does not exist/i, "The database refused a change the app tried to make."],
];

/** One everyday sentence for a common code error, or null when Pulse can't tell what it means. */
export function explainError(title: string): string | null {
  return ERRORS.find(([pattern]) => pattern.test(title))?.[1] ?? null;
}

const DB = "database|db|supabase|postgres\\w*|mongo\\w*|mysql|firebase|firestore";
const DB_FINE = new RegExp(`"(?:${DB})"\\s*:\\s*"?(?:ok|up|healthy|connected|online|true)\\b`, "i");
const DB_BROKEN = [
  new RegExp(`"(?:${DB})"\\s*:\\s*(?:"[^"]+"|false|\\{[^}]*"(?:down|error|unhealthy|unreachable|failed)")`, "i"),
  new RegExp(`\\b(?:${DB})\\b[^.<{}]{0,60}(?:paused|unreachable|unavailable|\\bdown\\b|offline|fail|error|timed? ?out|not respond|refused)`, "i"),
  new RegExp(`(?:fail|error|could not|couldn't|cannot|can't|unable)[^.<{}]{0,40}\\b(?:${DB})\\b`, "i"),
];

export const DATABASE_DOWN = "Your app's database is paused or down";

/** True when an app's own error answer names its database as the broken part. */
export function blamesDatabase(body: string | null | undefined): boolean {
  return !!body && !DB_FINE.test(body) && DB_BROKEN.some((pattern) => pattern.test(body));
}

/**
 * Why a failed backend check failed. The check page exists to report on the database, so a 503
 * from it nearly always means the database; "probably" goes away when the page says so itself.
 */
export function explainBackendFailure(statusCode: number | null | undefined, body: string | null | undefined): string | null {
  if (blamesDatabase(body)) return DATABASE_DOWN;
  if (!statusCode) return null;
  const isPage = /^\s*<(?:!doctype|html)/i.test(body ?? "");
  if (statusCode === 404 || (isPage && statusCode < 400)) return "Pulse couldn't find your backend check page. The address may be wrong, or the page isn't live yet";
  if (statusCode < 300) return "Your backend answered, but says something is wrong";
  if (body && DB_FINE.test(body)) return "Your database works, but another part of your backend is failing";
  if (statusCode === 503) return isPage ? "Your backend is switched off or overloaded" : "Your app's database is probably paused or down";
  if (statusCode === 502 || statusCode === 504) return "Your backend isn't answering. It may be switched off";
  if (statusCode >= 500) return "Your backend has an error. A database problem is a common cause";
  return explainStatusCode(statusCode);
}
