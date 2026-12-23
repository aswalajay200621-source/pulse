/**
 * Who opened a job's link. Only a job counts as a run: a person looking at the link in a browser
 * would start the clock, and Pulse would then report a missed run that was never due.
 */
export type PingKind = "job" | "test" | "person";

export function pingKind(request: { url: string; headers: { get(name: string): string | null } }): PingKind {
  if (new URL(request.url).searchParams.get("test") === "1") return "test";
  // Browsers send this when a page is opened in a tab. curl, fetch and schedulers don't.
  return request.headers.get("sec-fetch-dest") === "document" ? "person" : "job";
}
