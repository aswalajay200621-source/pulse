"use client";

import * as React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AlertCircle, CalendarClock, Trash2 } from "lucide-react";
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
  active: { label: "In progress", cls: "text-amber-600 dark:text-amber-400" },
  upcoming: { label: "Scheduled", cls: "text-foreground" },
  past: { label: "Finished", cls: "text-muted-foreground" },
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
    if (!res.data) setError(res.error ?? "We couldn't load maintenance windows.");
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

  return (
    <div className="space-y-4">
      <Card className="border-border/60">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <CalendarClock className="h-4 w-4 text-muted-foreground" /> Schedule maintenance
          </CardTitle>
          <CardDescription className="text-xs">
            Pulse stops uptime and health checks during this time, so planned work doesn&apos;t send alerts or lower your uptime.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="grid grid-cols-1 items-end gap-3 text-xs sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label htmlFor="mw-title" className="mb-1 block font-medium">Name (shown on your public status page)</label>
              <Input id="mw-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Database upgrade" />
            </div>
            <div>
              <label htmlFor="mw-start" className="mb-1 block font-medium">Starts</label>
              <Input id="mw-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div>
              <label htmlFor="mw-end" className="mb-1 block font-medium">Ends</label>
              <Input id="mw-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-4">
              <Button type="submit" size="sm" disabled={busy}>{busy ? "Working…" : "Schedule"}</Button>
              <span className="text-[11px] text-muted-foreground">Times are in your own timezone.</span>
              {error && (
                <span role="alert" className="flex items-center gap-1 text-red-500">
                  <AlertCircle className="h-3.5 w-3.5" /> {error}
                </span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {windows === null ? (
        <p className="p-4 text-xs text-muted-foreground">Loading…</p>
      ) : windows.length === 0 ? (
        <p className="p-4 text-xs text-muted-foreground">No maintenance scheduled.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
          {windows.map((w) => {
            const state = windowState(w);
            return (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-medium">{w.title}</p>
                  <p className="text-muted-foreground">
                    {new Date(w.starts_at).toLocaleString()} to {new Date(w.ends_at).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={STATE[state].cls}>{STATE[state].label}</span>
                  {state === "active" && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => endMaintenanceWindow(w.id))}>
                      End now
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${w.title}`}
                    disabled={busy}
                    onClick={() => run(() => deleteMaintenanceWindow(w.id))}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
