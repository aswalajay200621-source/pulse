export interface SearchApp {
  id: string;
  name: string;
  url: string;
}

const clean = (s: string) => s.toLowerCase().trim();

/** Everything whose text contains every typed word. An empty search shows everything. */
export function matches(query: string, ...texts: string[]): boolean {
  const text = clean(texts.join(" "));
  return clean(query).split(/\s+/).every((word) => text.includes(word));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The name at the top of the page for one part of the address. Never a long ID. */
export function crumbLabel(segment: string, apps: SearchApp[] | null): string {
  if (UUID.test(segment)) return apps?.find((a) => a.id === segment)?.name ?? "Details";
  const known: Record<string, string> = { dashboard: "Home", security: "Security Scans" };
  return known[segment] ?? segment.charAt(0).toUpperCase() + segment.slice(1);
}
