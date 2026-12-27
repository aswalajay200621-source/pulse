"use client";

import * as React from "react";
import { getHealthCheckResults, updateHealthCheckSettings, type HealthCheckResultRecord } from "@/app/actions/code-health";
import { timeAgo } from "@/components/bounties/shared";
import { Button } from "@/components/ui/button";
import { FixButton } from "@/components/shared/fix-button";
import { Input } from "@/components/ui/input";
import { CheckField, Code, CopyButton, Field, Fold, List, Note, Panel, Row, Section, dateTime, type Tone } from "@/components/shared/panel";
import { DATABASE_DOWN, explainBackendFailure, plainMessage } from "@/lib/plain-words";
import { buildHealthPrompt } from "@/lib/setup/health-prompt";

interface Props {
  applicationId: string;
  applicationName: string;
  applicationUrl: string;
  initialPath: string | null;
  initialEnabled: boolean;
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  healthy: { label: "Working", tone: "ok" },
  unhealthy: { label: "Not working", tone: "bad" },
  timeout: { label: "Too slow to answer", tone: "warn" },
  error: { label: "No answer", tone: "bad" },
};
const statusOf = (r: HealthCheckResultRecord) => STATUS[r.status] ?? STATUS.error;
const reasonOf = (r: HealthCheckResultRecord) =>
  r.status === "healthy" ? null : explainBackendFailure(r.status_code, r.response_excerpt) || plainMessage(r.error_message || "No answer");

/** Checks that say the same thing become one line, so 50 equal results don't fill the window. Newest first. */
function stretches(results: HealthCheckResultRecord[]) {
  const out: { label: string; tone: Tone; reason: string | null; from: string; to: string; count: number }[] = [];
  for (const r of results) {
    const { label, tone } = statusOf(r);
    const reason = reasonOf(r);
    const last = out[out.length - 1];
    if (last && last.label === label && last.reason === reason) {
      last.from = r.checked_at;
      last.count++;
    } else out.push({ label, tone, reason, from: r.checked_at, to: r.checked_at, count: 1 });
  }
  return out;
}

export function HealthCheckTab({ applicationId, applicationName, applicationUrl, initialPath, initialEnabled }: Props) {
  const [results, setResults] = React.useState<HealthCheckResultRecord[] | null>(null);
  const [path, setPath] = React.useState(initialPath || "/api/health");
  const [enabled, setEnabled] = React.useState(initialEnabled);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    getHealthCheckResults(applicationId).then((r) => setResults((r.success && r.data) || []));
  }, [applicationId]);

  const save = async () => {
    setSaving(true);
    setSaved(null);
    const res = await updateHealthCheckSettings(applicationId, { healthCheckPath: path.trim() || null, enabled });
    setSaved(res.success ? { ok: true, text: "Saved. This applies from the next check." } : { ok: false, text: res.error || "That didn't save. Try again." });
    setSaving(false);
  };

  const latest = results?.[0];
  const reason = latest && reasonOf(latest);
  const runs = stretches(results ?? []);
  // The page answered at least once (it always answers with JSON), so there is nothing left to set up
  const pageExists = (results ?? []).some((r) => r.status === "healthy" || r.response_excerpt?.trim().startsWith("{"));
  const typed = path.trim() || "/api/health";
  const address = /^https?:\/\//.test(typed) ? typed : `${applicationUrl.replace(/\/$/, "")}/${typed.replace(/^\//, "")}`;

  return (
    <Panel>
      {!results ? (
        <Note>Loading...</Note>
      ) : !latest ? (
        <Note>{initialEnabled ? "No checks yet. The first one runs within 10 minutes." : "Your website can open while its database is down, so nobody can log in or save anything. Pulse can watch for that too. It takes two steps."}</Note>
      ) : (
        <>
          {reason?.includes("database is") && (
            <Section title="What to do" hint={`${reason === DATABASE_DOWN ? "Open" : "First, open"} your database provider (for example Supabase) and restore or restart the database. Until then, logging in, saving and loading data may not work.`} />
          )}
          {latest.status !== "healthy" && pageExists && (
            <div className="flex flex-wrap items-center gap-3">
              <FixButton
                fix={{
                  appName: applicationName,
                  appUrl: applicationUrl,
                  problem: `The backend check fails: ${reason}`,
                  where: address,
                  meaning: "This page reports whether the backend and its database work. If it says the database can't be reached, the database is often paused, or its address or key changed.",
                  evidence: [{ label: "Status code", text: latest.status_code ? String(latest.status_code) : null }, { label: "Last answer", text: latest.response_excerpt }],
                }}
              />
            </div>
          )}
          <Section title="Recent checks" hint={`Pulse checks every few minutes. The last check was ${timeAgo(latest.checked_at)}.`}>
            <List>
              {runs.slice(0, 8).map((r, i) => (
                <Row
                  key={r.to}
                  tone={r.tone}
                  title={r.label}
                  note={r.reason}
                  value={r.count === 1 ? timeAgo(r.to) : i === runs.length - 1 ? `Last ${r.count} checks` : `${r.count} checks`}
                  valueTone="off"
                />
              ))}
            </List>
            {runs.length === 1 && latest.status !== "healthy" && <Note>It has been like this since at least {dateTime(runs[0].from)}.</Note>}
          </Section>
        </>
      )}

      <List>
        {results && !pageExists && (
          <Fold title="Add a small check page to your app" note="An AI tool can do it for you" defaultOpen>
            <Note>Pulse visits this page to see if your database works. Copy the instructions into an AI coding tool such as Claude Code, Cursor or Copilot, opened in your app&apos;s project. Then put your app live.</Note>
            <CopyButton text={buildHealthPrompt({ address })} label="Copy instructions" variant="default" />
          </Fold>
        )}
        <Fold title={initialEnabled ? "Settings" : "Turn on the check"} value={enabled ? "On" : "Off"} defaultOpen={!initialEnabled}>
          <Field label="Address of your check page" hint="Leave this as it is, unless your AI tool or developer gave you a different address.">
            <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/api/health" />
          </Field>
          <CheckField checked={enabled} onChange={setEnabled}>Check my backend and database</CheckField>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={save} disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
            {saved && <Note tone={saved.ok ? "ok" : "bad"}>{saved.text}</Note>}
          </div>
        </Fold>
        {latest?.response_excerpt && (
          <Fold title="Details for your developer">
            <Code title="Last answer" hint={latest.status_code ? `Status code ${latest.status_code}` : undefined} code={latest.response_excerpt} />
          </Fold>
        )}
      </List>
    </Panel>
  );
}
