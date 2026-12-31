/** What Settings shows after coming back from GitHub. Links carry only a code, so nobody can put their own words on the page. */
const MESSAGES: Record<string, string> = {
  "bad-link": "GitHub didn't tell us which account to connect. Please try again.",
  "expired": "That took too long or was interrupted. Please connect GitHub again.",
  "not-ready": "GitHub isn't ready on this Pulse site yet.",
  "not-owner": "GitHub didn't confirm that you can see all the projects in this account. Ask its owner to connect it.",
  "taken": "This GitHub account is already connected to another Pulse account.",
  "failed": "We couldn't connect GitHub. Please try again.",
};

export function githubError(code: string | null | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : MESSAGES.failed;
}
