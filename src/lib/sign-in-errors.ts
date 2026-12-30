/** Messages the sign-in page can show after a redirect. Links carry only the code, so nobody can put their own words on the page. */
const MESSAGES: Record<string, string> = {
  "confirm-link": "This link was already used or is too old. Try signing in: your email may already be confirmed. If that doesn't work, sign up again.",
  "reset-link": "This link was already used or is too old. Press \"Forgot password?\" to get a new one.",
  "github": "Please sign in first, then connect GitHub.",
  "failed": "Signing in didn't work. Please try again.",
};

export function signInError(code: string | null | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : MESSAGES.failed;
}
