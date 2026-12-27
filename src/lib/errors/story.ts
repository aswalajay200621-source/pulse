import { describeStatusCode } from "@/lib/plain-words";

/**
 * Turns the last things recorded before an error into plain sentences: "They pressed “Donate”.
 * Sending “donations” failed." No database access here, so it can be tested alone.
 */
export interface Crumb {
  t?: number | null;
  type: string;
  message: string;
  level?: string;
}

export interface StoryStep {
  at: number | null;
  text: string;
  bad: boolean;
}

const MAX_STEPS = 6;
const SERVERS = new Set(["Node.js", "Python", "PHP"]);

/** Does this report come from a visitor's browser? A server handles many visitors at once, so it has no "they". */
export const fromVisitor = (family: string | null | undefined): boolean => !SERVERS.has(family ?? "");

const looksLikeId = (s: string) => /^\d+$/.test(s) || /^[0-9a-f-]{16,}$/i.test(s) || s.includes("REDACTED");
const NOISE = /^(api|rest|graphql|trpc|v\d+|index(\.\w+)?)$/i;

/** "/api/v1/donations/123" -> "donations" */
function lastWord(address: string): string | null {
  const path = address.replace(/^https?:\/\/[^/]+/i, "").replace(/[?#].*$/, "");
  const parts = path.split("/").filter((p) => p && !looksLikeId(p) && !NOISE.test(p));
  const last = parts.at(-1);
  if (!last) return null;
  let word = last;
  try { word = decodeURIComponent(last); } catch { /* keep it as it is */ }
  return word.replace(/\.\w{2,5}$/, "").replace(/[-_]+/g, " ").trim().slice(0, 40) || null;
}

interface Clause {
  at: number | null;
  /** Something the visitor did, so it can start with "They" */
  they: boolean;
  text: string;
  bad: boolean;
}

function clause(c: Crumb): Omit<Clause, "at"> | null {
  const message = String(c.message ?? "").trim();
  if (c.type === "click") {
    const m = /^([a-z][\w-]*)[^"]*(?:"(.*)")?$/i.exec(message);
    if (!m) return null;
    const [, tag, label] = [m[0], m[1].toLowerCase(), m[2]?.trim()];
    if (!label) return tag === "button" ? { they: true, text: "pressed a button", bad: false } : null;
    if (tag === "input" || tag === "textarea" || tag === "select") return { they: true, text: `used the “${label}” field`, bad: false };
    return { they: true, text: tag === "a" ? `pressed the link “${label}”` : `pressed “${label}”`, bad: false };
  }
  if (c.type === "navigation") {
    const to = message.split(" -> ").at(-1) ?? "";
    const word = lastWord(to);
    return { they: true, text: word ? `went to the “${word}” page` : to === "/" ? "went to the home page" : "went to another page", bad: false };
  }
  if (c.type === "http") {
    const m = /^(\w+) (.*) -> (\d{3}|network error)$/.exec(message);
    if (!m) return null;
    const status = Number(m[3]);
    const failed = !status || status >= 400;
    const reading = /^(GET|HEAD|OPTIONS)$/.test(m[1]);
    if (!failed && reading) return null; // pages load many things: only trouble is worth telling
    const word = lastWord(m[2]);
    const what = `${reading ? "loading" : m[1] === "DELETE" ? "deleting" : "sending"} ${word ? `“${word}”` : "something"}`;
    if (!failed) return { they: false, text: `${what} worked`, bad: false };
    const why = status ? describeStatusCode(status).replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase()) : "no connection";
    return { they: false, text: `${what} failed: ${why}`, bad: true };
  }
  if (c.type === "pulse") return { they: false, text: "another error happened", bad: true };
  if (c.type === "console" || !message) return null; // for developers, shown in the details
  return { they: false, text: `the app noted: ${message.replace(/\s+/g, " ").slice(0, 120)}`, bad: c.level === "error" };
}

function clauses(crumbs: Crumb[] | null | undefined, page?: string | null): Clause[] {
  const out: (Clause & { times: number })[] = [];
  for (const c of crumbs ?? []) {
    const next = clause(c);
    if (!next) continue;
    const last = out.at(-1);
    if (last && last.text === next.text) {
      last.times++;
      last.at = c.t ?? last.at;
    } else out.push({ ...next, at: c.t ?? null, times: 1 });
  }
  // Without a page change in a full history, they were on this page the whole time
  const word = page && page !== "/" ? lastWord(page) : null;
  if (out.length && word && (crumbs?.length ?? 0) < 30 && !crumbs?.some((c) => c.type === "navigation")) {
    out.unshift({ at: null, they: true, text: `opened the “${word}” page`, bad: false, times: 1 });
    if (out.length > MAX_STEPS) out.splice(1, out.length - MAX_STEPS);
  }
  return out.slice(-MAX_STEPS).map(({ times, ...c }) => (times > 1 ? { ...c, text: `${c.text} (${times} times)` } : c));
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Oldest first. Empty when nothing useful was recorded. `page` is where the error happened. */
export function errorStory(crumbs: Crumb[] | null | undefined, page?: string | null): StoryStep[] {
  return clauses(crumbs, page).map((c) => ({ at: c.at, text: c.they ? `They ${c.text}` : capital(c.text), bad: c.bad }));
}

/** The last three steps as one sentence, for alerts. */
export function storySentence(crumbs: Crumb[] | null | undefined, page?: string | null): string | null {
  const last = clauses(crumbs, page).slice(-3);
  if (!last.length) return null;
  const parts = last.map((c, i) => (c.they && !last[i - 1]?.they ? `they ${c.text}` : c.text));
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")}, then ${parts.at(-1)}`;
  return `${capital(text)}.`;
}
