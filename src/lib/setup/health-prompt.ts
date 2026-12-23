/** Instructions for an AI coding tool: add the page Pulse visits to see if the backend and database work. */
export function buildHealthPrompt({ address }: { address: string }): string {
  return `Add one small check page to this app, so Pulse (a monitoring tool) can tell me when my backend or database stops working.

WHAT I NEED
- A public GET address: ${address}
- When the database answers: status code 200 and this JSON: {"status":"ok","database":"ok"}
- When it doesn't answer within 5 seconds, or gives an error: status code 503 and this JSON: {"status":"error","database":"unreachable"}

HOW
1. First check that this project is the one behind that address. If it isn't, or the backend lives at a different address, tell me before changing anything.
2. If a page like this already exists, fix it instead of adding a second one.
3. Find out how this project talks to its database, and reuse that connection. Ask it for something tiny every time, such as SELECT 1 or one id from a small table.
   - Some libraries, such as supabase-js, return an error instead of throwing it. Check for that too.
   - If there is no database, leave "database" out and answer 200 with {"status":"ok"}.
4. The answer must be fresh on every visit: turn off caching for this address.
5. It must open without logging in. If a login check, redirect or "send every page to index.html" rule covers it, add an exception for this one address only.

RULES
- Only read from the database. Never change data.
- Never show error messages, keys, passwords or user data in the answer.
- Do not install packages, and do not change anything else.

WHEN DONE
- Test it if you can, and tell me what it answered.
- List every file you created or changed, and tell me how to put the app live.
- If the final address is different from the one above, tell me, so I can enter it in Pulse.
`;
}
