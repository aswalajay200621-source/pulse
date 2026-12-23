/** Instructions for an AI coding tool: add the file that proves the site is the user's. */
export function buildVerifyPrompt({ origin, token }: { origin: string; token: string }): string {
  return `Add one small text file to this website, so Pulse (a monitoring tool) can confirm the site is mine.

WHAT I NEED
- This address must open the file: ${origin}/.well-known/pulse-verify.txt
- The file must contain only this line, with nothing before or after it:
${token}

HOW
1. First check that this project is the one behind ${origin}. If it looks like a different project, or only a backend, stop and tell me.
2. Find the folder whose files are served from the root of the site:
   - Next.js, React (Vite or Create React App), Vue, Nuxt 3 or later, Astro: public/
   - SvelteKit, Gatsby: static/
   - Angular: the folder listed under "assets" in angular.json
   - Laravel: public/
   - Plain HTML: the folder that holds the home page's index.html
   - Express, Flask, Django or anything else: the static folder if it is served from the root. If not, add a GET route for /.well-known/pulse-verify.txt that returns the line as plain text.
3. Create .well-known/pulse-verify.txt there. The folder name starts with a dot.
4. Make sure the file reaches the live site: no ignore file, build setting, redirect, login check or "send every page to index.html" rule may block or replace it. If one does, add an exception for this one address only.

RULES
- Do not change the code. It is not a secret, so it is fine to commit it.
- Do not install packages, and do not change anything else.

WHEN DONE
- List every file you created or changed.
- Tell me how to put the site live. Then I will open the address above and should see only the code.
`;
}
