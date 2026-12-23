/** Instructions for an AI coding tool: make a scheduled job tell Pulse each time it has run. */
export function buildJobPrompt({ name, url, every }: { name: string; url: string; every: string }): string {
  return `Connect one scheduled job in this project to Pulse (a monitoring tool), so I get an alert if the job stops running.

THE JOB
- I call it "${name}" in Pulse. It should run every ${every}.
- Find the job in this project that matches. If you can't find it, or more than one could match, ask me before changing anything.

WHAT TO ADD
- Each time the job finishes successfully, send one GET request to this link:
${url}
- If the job fails, do not send it. That silence is how Pulse knows something is wrong.

RULES
- A problem reaching Pulse must never break or delay the job: stop waiting after 10 seconds and ignore any error.
- Treat the link like a password. Put it in an environment variable named PULSE_JOB_URL, never in code that visitors can see, and never commit it.
- Do not install packages, and do not change when the job runs or what it does.

WHEN DONE
- Tell me which job you connected and list every file you changed.
- Tell me where to add PULSE_JOB_URL and how to put the change live.
- If the job really runs at a different interval than every ${every}, tell me, so I can correct it in Pulse.
`;
}
