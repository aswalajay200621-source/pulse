"use client";

import * as React from "react";
import { getHealthCheckResults, updateHealthCheckSettings, type HealthCheckResultRecord } from "@/app/actions/code-health";
import { timeAgo } from "@/components/bounties/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckField, Code, Field, Fold, List, Note, Panel, Row, Section, dateTime, type Tone } from "@/components/shared/panel";
import { DATABASE_DOWN, explainBackendFailure, plainMessage } from "@/lib/plain-words";

interface Props {
  applicationId: string;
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

const NEXTJS = `// src/app/api/health/route.ts
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    await Promise.race([
      yourDatabase.query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]);
    return NextResponse.json({ status: 'ok', database: 'ok' }, { status: 200 });
  } catch {
    return NextResponse.json({ status: 'error', database: 'unreachable' }, { status: 503 });
  }
}`;

const EXPRESS = `// Express
app.get('/api/health', async (req, res) => {
  try {
    await Promise.race([
      yourDatabase.query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]);
    res.status(200).json({ status: 'ok', database: 'ok' });
  } catch {
    res.status(503).json({ status: 'error', database: 'unreachable' });
  }
});`;

const PYTHON = `@app.get("/api/health")
def health_check():
    try:
        # Run a quick query with a 5-second timeout
        db.execute("SELECT 1", timeout=5)
        return {"status": "ok", "database": "ok"}, 200
    except Exception:
        return {"status": "error", "database": "unreachable"}, 503`;

export function HealthCheckTab({ applicationId, applicationUrl, initialPath, initialEnabled }: Props) {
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

  return (
    <Panel>
      {!results ? (
        <Note>Loading...</Note>
      ) : !latest ? (
        <Note>{initialEnabled ? "No checks yet. The first one runs within 10 minutes." : "Pulse can check the part of your app that people don't see, and its database. Turn it on below."}</Note>
      ) : (
        <>
          {reason?.includes("database is") && (
            <Section title="What to do" hint={`${reason === DATABASE_DOWN ? "Open" : "First, open"} your database provider (for example Supabase) and restore or restart the database. Until then, logging in, saving and loading data may not work.`} />
          )}
          <Section title="Recent checks" hint={`Pulse checks every 10 minutes. The last check was ${timeAgo(latest.checked_at)}.`}>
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
        <Fold title="Settings" value={enabled ? "On" : "Off"} defaultOpen={!initialEnabled}>
          <Field label="Address of your check page" hint={`A small page on your app that answers "ok" when the database works. For example ${applicationUrl.replace(/\/$/, "")}/api/health`}>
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
        <Fold title="Code for the check page" note="For your developer">
          <Note>Replace the database line with your own. Without it, the check can&apos;t tell when your database is down.</Note>
          <Code title="Next.js" code={NEXTJS} />
          <Code title="Express" code={EXPRESS} />
          <Code title="Python (FastAPI or Flask)" code={PYTHON} />
        </Fold>
      </List>
    </Panel>
  );
}
