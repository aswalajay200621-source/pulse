"use client";

import * as React from "react";
import {
  getHeartbeatMonitors,
  createHeartbeatMonitor,
  toggleHeartbeatPause,
  regenerateHeartbeatSlug,
  deleteHeartbeatMonitor,
  type HeartbeatMonitorRecord,
} from "@/app/actions/heartbeat";
import { Button } from "@/components/ui/button";
import { FixButton } from "@/components/shared/fix-button";
import { Input } from "@/components/ui/input";
import { Code, CopyButton, CopyLine, DOT, Field, Fold, List, Note, Panel, Point, dateTime, type Tone } from "@/components/shared/panel";
import { heartbeatState } from "@/lib/monitoring/heartbeat-state";
import { runLength, type JobRun } from "@/lib/monitoring/job-runs";
import { buildJobPrompt } from "@/lib/setup/job-prompt";
import { cn } from "@/lib/utils";

const STATE: Record<ReturnType<typeof heartbeatState>, { label: string; tone: Tone }> = {
  paused: { label: "Paused", tone: "off" },
  waiting: { label: "Waiting for the first run", tone: "off" },
  healthy: { label: "On time", tone: "ok" },
  late: { label: "Late", tone: "warn" },
  missed: { label: "Didn't run", tone: "bad" },
  failed: { label: "Failed", tone: "bad" },
};

const minutes = (n: number) => (n === 1 ? "minute" : n === 60 ? "hour" : n === 1440 ? "day" : n % 60 === 0 ? `${n / 60} hours` : `${n} minutes`);

function runText(run: JobRun, newest: boolean): { text: string; tone: Tone } {
  if (!run.finished_at) {
    const fresh = newest && Date.now() - new Date(run.started_at ?? 0).getTime() < 24 * 60 * 60_000;
    return fresh ? { text: "Started, not finished yet", tone: "off" } : { text: "Started, but never finished", tone: "warn" };
  }
  const took = runLength(run);
  return run.ok ? { text: took ? `Worked, took ${took}` : "Worked", tone: "ok" } : { text: took ? `Failed after ${took}` : "Failed", tone: "bad" };
}

function Runs({ runs }: { runs: JobRun[] }) {
  return (
    <Point title="Latest runs">
      <ul className="mt-2 space-y-2.5">
        {runs.slice(0, 5).map((run, i) => {
          const { text, tone } = runText(run, i === 0);
          return (
            <li key={run.id} className="flex items-start gap-3">
              <span aria-hidden className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", DOT[tone])} />
              <span className="min-w-0 flex-1 break-words"><span className="text-foreground">{text}</span>{run.note && <span className="block">{run.note}</span>}</span>
              <span className="shrink-0">{dateTime(run.finished_at ?? run.started_at ?? 0)}</span>
            </li>
          );
        })}
      </ul>
    </Point>
  );
}

/** Tries the link without leaving Pulse. It doesn't count as a run, so it never causes an alert. */
function TestLink({ url }: { url: string }) {
  const [state, setState] = React.useState<"idle" | "busy" | "ok" | "bad">("idle");
  const test = async () => {
    setState("busy");
    const ok = await fetch(`${url}?test=1`, { cache: "no-store" }).then((r) => r.ok, () => false);
    setState(ok ? "ok" : "bad");
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={test} disabled={state === "busy"}>{state === "busy" ? "Testing..." : "Test the link"}</Button>
      {state === "ok" && <Note tone="ok">The link works. This was only a test, so it doesn&apos;t count as a run.</Note>}
      {state === "bad" && <Note tone="bad">The link didn&apos;t answer. Try again in a minute.</Note>}
    </>
  );
}

export function HeartbeatTab({ applicationId, app }: { applicationId: string; app: { name: string; url: string } }) {
  const [monitors, setMonitors] = React.useState<HeartbeatMonitorRecord[] | null>(null);
  const [name, setName] = React.useState("");
  const [interval, setInterval] = React.useState("5");
  const [grace, setGrace] = React.useState("2");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    getHeartbeatMonitors(applicationId).then((res) => {
      setMonitors(res.data ?? []);
      if (!res.data) setError(res.error ?? "We couldn't load your scheduled jobs.");
    });
    // A run shows up here by itself while the window is open
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      const res = await getHeartbeatMonitors(applicationId).catch(() => null);
      if (res?.data) setMonitors(res.data);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [applicationId]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await createHeartbeatMonitor(applicationId, { name, expectedIntervalMinutes: Number(interval), graceMinutes: Number(grace) });
    if (res.data) {
      setMonitors((prev) => [res.data!, ...(prev ?? [])]);
      setName("");
    } else setError(res.error ?? "The job wasn't added. Try again.");
    setBusy(false);
  };

  const change = async (action: Promise<{ data?: HeartbeatMonitorRecord; error?: string }>) => {
    setBusy(true);
    setError(null);
    const res = await action;
    if (res.data) setMonitors((prev) => (prev ?? []).map((m) => (m.id === res.data!.id ? { ...res.data!, runs: m.runs } : m)));
    else setError(res.error ?? "That didn't save. Try again.");
    setBusy(false);
  };

  const remove = async (m: HeartbeatMonitorRecord) => {
    if (!confirm(`Delete "${m.name}"? Its link will stop working.`)) return;
    const res = await deleteHeartbeatMonitor(m.id);
    if (res.ok) setMonitors((prev) => (prev ?? []).filter((x) => x.id !== m.id));
    else setError(res.error ?? "The job wasn't deleted. Try again.");
  };

  if (!monitors) return <Note>Loading...</Note>;

  return (
    <Panel>
      {error && <Note tone="bad">{error}</Note>}
      <List>
        {monitors.map((m) => {
          const state = heartbeatState(m);
          const { label, tone } = STATE[state];
          const url = `${window.location.origin}/api/heartbeat/${m.slug}`;
          const lastFailed = m.runs?.find((r) => r.finished_at);
          const next = m.last_ping_at && state !== "paused" && state !== "waiting" ? new Date(m.last_ping_at).getTime() + m.expected_interval_minutes * 60_000 : null;
          return (
            <Fold
              key={m.id}
              tone={tone}
              title={m.name}
              note={`Every ${minutes(m.expected_interval_minutes)}. ${m.last_ping_at ? `Last ran ${dateTime(m.last_ping_at)}` : "Hasn't run yet"}`}
              value={state === "waiting" && m.last_ping_at ? "Waiting for the next run" : label}
            >
              {next && <Point title={next < Date.now() ? "Should have run" : "Next run expected"}>{dateTime(next)}. Pulse waits {m.grace_minutes} extra {m.grace_minutes === 1 ? "minute" : "minutes"} before alerting you.</Point>}
              {m.runs && m.runs.length > 0 && <Runs runs={m.runs} />}
              {state === "failed" && (
                <div className="flex flex-wrap items-center gap-3">
                  <FixButton
                    fix={{
                      appName: app.name,
                      appUrl: app.url,
                      problem: `The scheduled job "${m.name}" failed`,
                      meaning: "The job ran and reported by itself that it went wrong.",
                      evidence: [
                        { label: "When", text: m.last_ping_at ? dateTime(m.last_ping_at) : null },
                        { label: "What the job said", text: lastFailed?.ok === false ? lastFailed.note : null },
                      ],
                    }}
                  />
                </div>
              )}
              {state === "missed" && (
                <div className="flex flex-wrap items-center gap-3">
                  <FixButton
                    fix={{
                      appName: app.name,
                      appUrl: app.url,
                      problem: `The scheduled job "${m.name}" didn't run`,
                      meaning: `It should run every ${minutes(m.expected_interval_minutes)} and open its Pulse link each time it finishes. Either the job stopped, it fails before the end, or it never opens the link.`,
                      where: url,
                      evidence: [{ label: "Last run", text: m.last_ping_at ? dateTime(m.last_ping_at) : "never" }],
                    }}
                  />
                </div>
              )}
              {state !== "paused" && (
                <div className="space-y-3">
                  <Point title="Connect your job">Copy the instructions into an AI coding tool such as Claude Code, Cursor or Copilot, opened in the project that runs this job. Each run then shows up here, with how long it took and if it failed.</Point>
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyButton text={buildJobPrompt({ name: m.name, url, every: minutes(m.expected_interval_minutes) })} label="Copy instructions" variant={state === "missed" || state === "failed" ? "outline" : "default"} />
                    <TestLink key={url} url={url} />
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => change(toggleHeartbeatPause(m.id, m.status !== "paused"))}>{m.status === "paused" ? "Resume" : "Pause"}</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm("Make a new link? The old one will stop working.") && change(regenerateHeartbeatSlug(m.id))}>Make a new link</Button>
                <Button size="sm" variant="ghost" className="text-rose-600 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-400" onClick={() => remove(m)}>Delete</Button>
              </div>
              <Fold title="Connect it yourself">
                <Note>The job should open this link each time it finishes. You don&apos;t need to open it.</Note>
                <CopyLine text={url} />
                <Code title="When it finishes" code={`curl -fsS "${url}"`} />
                <Code title="When it starts, to see how long it takes (optional)" code={`curl -fsS "${url}?state=start"`} />
                <Code title="When it fails (optional)" code={`curl -fsS "${url}?state=failed&note=What+went+wrong"`} />
              </Fold>
            </Fold>
          );
        })}
        <Fold title="Add a job" note="For things that run by themselves, like a nightly backup" defaultOpen={monitors.length === 0}>
          <form onSubmit={create} className="space-y-5">
            <Note>The job opens a Pulse link each time it runs. If that doesn&apos;t happen in time, Pulse alerts you, usually within 10 minutes.</Note>
            <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nightly backup" /></Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Runs every (minutes)"><Input type="number" min={1} value={interval} onChange={(e) => setInterval(e.target.value)} /></Field>
              <Field label="Extra wait before alerting (minutes)"><Input type="number" min={0} value={grace} onChange={(e) => setGrace(e.target.value)} /></Field>
            </div>
            <Button type="submit" size="sm" disabled={busy}>{busy ? "Adding..." : "Add job"}</Button>
          </form>
        </Fold>
      </List>
    </Panel>
  );
}
