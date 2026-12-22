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
import { Input } from "@/components/ui/input";
import { Code, CopyLine, Field, Fold, List, Note, Panel, Point, dateTime, type Tone } from "@/components/shared/panel";
import { heartbeatState } from "@/lib/monitoring/heartbeat-state";

const STATE: Record<ReturnType<typeof heartbeatState>, { label: string; tone: Tone }> = {
  paused: { label: "Paused", tone: "off" },
  waiting: { label: "Waiting for the first run", tone: "off" },
  healthy: { label: "On time", tone: "ok" },
  late: { label: "Late", tone: "warn" },
  missed: { label: "Didn't run", tone: "bad" },
};

const minutes = (n: number) => (n === 1 ? "minute" : n === 60 ? "hour" : n === 1440 ? "day" : n % 60 === 0 ? `${n / 60} hours` : `${n} minutes`);

export function HeartbeatTab({ applicationId }: { applicationId: string }) {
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
    if (res.data) setMonitors((prev) => (prev ?? []).map((m) => (m.id === res.data!.id ? res.data! : m)));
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
              <div className="space-y-2">
                <p className="text-[13px] font-medium text-foreground">Link the job opens each time it runs</p>
                <CopyLine text={url} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => change(toggleHeartbeatPause(m.id, m.status !== "paused"))}>{m.status === "paused" ? "Resume" : "Pause"}</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm("Make a new link? The old one will stop working.") && change(regenerateHeartbeatSlug(m.id))}>Make a new link</Button>
                <Button size="sm" variant="ghost" className="text-rose-600 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-400" onClick={() => remove(m)}>Delete</Button>
              </div>
              <Fold title="Code for your developer">
                <Code title="Command line" code={`curl -fsS "${url}"`} />
                <Code title="JavaScript" code={`await fetch("${url}");`} />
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
