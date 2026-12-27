/** Instructions for an AI coding tool: make a scheduled job tell Pulse each time it has run. */
export function buildJobPrompt({ name, url, every }: { name: string; url: string; every: string }): string {
  return `Connect one scheduled job in this project to Pulse (a monitoring tool), so I get an alert if the job fails or stops running, and can see how long it takes.

THE JOB
- I call it "${name}" in Pulse. It should run every ${every}.
- Find the job in this project that matches. If you can't find it, or more than one could match, ask me before changing anything.

WHAT TO ADD
Send one GET request at each of these moments:
- When the job starts:
${url}?state=start
- When it finishes and everything worked:
${url}
- When it fails, with a short reason (at most 200 characters, URL-encoded):
${url}?state=failed&note=REASON

RULES
- A problem reaching Pulse must never break or delay the job: stop waiting after 10 seconds and ignore any error.
- The reason must never contain passwords, keys, email addresses or other personal details. A few words such as "The backup file is empty" are enough.
- Reporting a failure must not hide it: the job should still fail the way it does today.
- Treat the link like a password. Put it in an environment variable named PULSE_JOB_URL, never in code that visitors can see, and never commit it.
- Do not install packages, and do not change when the job runs or what it does.

WHEN DONE
- Tell me which job you connected and list every file you changed.
- Tell me where to add PULSE_JOB_URL and how to put the change live.
- If the job really runs at a different interval than every ${every}, tell me, so I can correct it in Pulse.
`;
}
