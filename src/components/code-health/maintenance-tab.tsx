"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Fold, List, Note, Panel, Row, Section, dateTime } from "@/components/shared/panel";
import { Trash2 } from "lucide-react";
import {
  createMaintenanceWindow,
  deleteMaintenanceWindow,
  endMaintenanceWindow,
  getMaintenanceWindows,
  type MaintenanceWindow,
} from "@/app/actions/maintenance";
import { windowState } from "@/lib/monitoring/maintenance";

/** Value for <input type="datetime-local"> in the user's own timezone. */
function localInput(d: Date): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const STATE = {
  active: { label: "In progress", tone: "warn" },
  upcoming: { label: "Scheduled", tone: "ok" },
  past: { label: "Finished", tone: "off" },
} as const;

export function MaintenanceTab({ applicationId }: { applicationId: string }) {
  const [windows, setWindows] = React.useState<MaintenanceWindow[] | null>(null);
  const [title, setTitle] = React.useState("");
  const [start, setStart] = React.useState(() => localInput(new Date()));
  const [end, setEnd] = React.useState(() => localInput(new Date(Date.now() + 3_600_000)));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const res = await getMaintenanceWindows(applicationId).catch(() => ({ data: undefined, error: undefined }));
    setWindows(res.data ?? []);
    if (!res.data) setError(res.error ?? "We couldn't load your planned maintenance.");
  }, [applicationId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, onOk?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (res.success) {
        onOk?.();
        await load();
      } else setError(res.error ?? "Something went wrong.");
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!start || !end) {
      setError("Pick a start and an end time.");
      return;
    }
    void run(
      () =>
        createMaintenanceWindow(applicationId, {
          title,
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(end).toISOString(),
        }),
      () => setTitle("")
    );
  };

  const past = (windows ?? []).filter((w) => windowState(w) === "past");
  const current = (windows ?? []).filter((w) => windowState(w) !== "past");
  const row = (w: MaintenanceWindow) => {
    const state = windowState(w);
    return (
      <Row key={w.id} tone={STATE[state].tone} title={w.title} note={`${dateTime(w.starts_at)} to ${dateTime(w.ends_at)}`} value={STATE[state].label}>
        {state === "active" && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => endMaintenanceWindow(w.id))}>End now</Button>}
        <Button size="sm" variant="ghost" aria-label={`Delete ${w.title}`} disabled={busy} onClick={() => run(() => deleteMaintenanceWindow(w.id))}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </Row>
    );
  };

  if (!windows) return <Note>Loading...</Note>;

  return (
    <Panel>
      {error && <Note tone="bad">{error}</Note>}
      <Section title={current.length ? "Planned work" : undefined} hint="Pulse stops checking during planned work, so it doesn't send alerts or count as an outage.">
        {current.length > 0 && <List>{current.map(row)}</List>}
      </Section>
      <List>
        <Fold title="Plan maintenance" defaultOpen={current.length === 0}>
          <form onSubmit={submit} className="space-y-5">
            <Field label="Name" hint="People see this on your public status page.">
              <Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Database upgrade" />
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Starts"><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
              <Field label="Ends"><Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            </div>
            <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving..." : "Plan it"}</Button>
          </form>
        </Fold>
        {past.length > 0 && <Fold title="Finished" value={past.length}><List>{past.map(row)}</List></Fold>}
      </List>
    </Panel>
  );
}
