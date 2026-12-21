"use client";

import * as React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getHeartbeatMonitors,
  createHeartbeatMonitor,
  toggleHeartbeatPause,
  regenerateHeartbeatSlug,
  deleteHeartbeatMonitor,
  type HeartbeatMonitorRecord,
} from "@/app/actions/heartbeat";
import { heartbeatState } from "@/lib/monitoring/heartbeat-state";
import { Activity, Copy, RefreshCw, Trash2, Pause, Play, AlertCircle } from "lucide-react";

const STATE_STYLE = {
  paused: { label: "Paused", color: "text-muted-foreground" },
  waiting: { label: "Waiting for first ping", color: "text-amber-500" },
  healthy: { label: "Healthy", color: "text-emerald-500" },
  late: { label: "Late", color: "text-amber-500" },
  missed: { label: "Missed", color: "text-red-500" },
} as const;

function computeMonitorState(m: HeartbeatMonitorRecord): { label: string; color: string; nextExpected: string | null } {
  const state = heartbeatState(m);
  const { label, color } = STATE_STYLE[state];
  if (state === "paused" || state === "waiting" || !m.last_ping_at) {
    // Resumed after a pause: it has pinged before, so it's the next ping we wait for
    return { label: m.last_ping_at && state === "waiting" ? "Waiting for next ping" : label, color, nextExpected: null };
  }
  const nextMs = new Date(m.last_ping_at).getTime() + m.expected_interval_minutes * 60_000;
  return { label, color, nextExpected: new Date(nextMs).toLocaleString() };
}

export function HeartbeatTab({ applicationId }: { applicationId: string }) {
  const [monitors, setMonitors] = React.useState<HeartbeatMonitorRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [name, setName] = React.useState("");
  const [interval, setInterval] = React.useState("5");
  const [grace, setGrace] = React.useState("2");
  const [creating, setCreating] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const res = await getHeartbeatMonitors(applicationId);
    if (res.data) setMonitors(res.data);
    setLoading(false);
  }, [applicationId]);

  React.useEffect(() => { load(); }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setCreating(true);
    const res = await createHeartbeatMonitor(applicationId, {
      name,
      expectedIntervalMinutes: Number(interval),
      graceMinutes: Number(grace),
    });
    if (res.error) setErrorMsg(res.error);
    else if (res.data) {
      setMonitors((prev) => [res.data!, ...prev]);
      setName("");
    }
    setCreating(false);
  };

  const baseUrl = typeof window !== "undefined" ? window.location.origin : "";

  const copy = (id: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  if (loading) return <div className="p-4 text-xs text-muted-foreground">Loading heartbeat monitors...</div>;

  return (
    <div className="space-y-4">
      <Card className="border-border/60">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Activity className="h-4 w-4 text-muted-foreground" />
            Heartbeat Monitors
          </CardTitle>
          <CardDescription className="text-xs">
            Use this to know if a scheduled job or background worker stops running. Your job pings a link each time it runs. If a ping doesn't arrive in time (interval plus grace), PULSE alerts you, usually within 10 minutes. You also hear when it starts again.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end text-xs">
            <div className="sm:col-span-2">
              <label className="block font-medium mb-1">Monitor Name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Nightly Backup" />
            </div>
            <div>
              <label className="block font-medium mb-1">Every (min)</label>
              <Input type="number" min={1} value={interval} onChange={(e) => setInterval(e.target.value)} />
            </div>
            <div>
              <label className="block font-medium mb-1">Grace (min)</label>
              <Input type="number" min={0} value={grace} onChange={(e) => setGrace(e.target.value)} />
            </div>
            <div className="sm:col-span-4 flex items-center gap-3">
              <Button type="submit" size="sm" disabled={creating}>
                {creating ? "Creating..." : "Create Heartbeat Monitor"}
              </Button>
              {errorMsg && (
                <span className="text-xs text-red-500 flex items-center gap-1">
                  <AlertCircle className="h-3.5 w-3.5" /> {errorMsg}
                </span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {monitors.map((m) => {
        const st = computeMonitorState(m);
        const pingUrl = `${baseUrl}/api/heartbeat/${m.slug}`;
        const curlCmd = `curl -fsS "${pingUrl}"`;
        const nodeCmd = `await fetch("${pingUrl}");`;
        return (
          <Card key={m.id} className="border-border/60">
            <CardContent className="p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-sm">{m.name}</span>
                  <span className={`ml-2 font-mono font-semibold ${st.color}`}>{st.label}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const res = await toggleHeartbeatPause(m.id, m.status !== "paused");
                      if (res.data) setMonitors((p) => p.map((x) => (x.id === m.id ? res.data! : x)));
                    }}
                  >
                    {m.status === "paused" ? <Play className="h-3 w-3 mr-1" /> : <Pause className="h-3 w-3 mr-1" />}
                    {m.status === "paused" ? "Resume" : "Pause"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const res = await regenerateHeartbeatSlug(m.id);
                      if (res.data) setMonitors((p) => p.map((x) => (x.id === m.id ? res.data! : x)));
                    }}
                  >
                    <RefreshCw className="h-3 w-3 mr-1" /> Regenerate
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-red-500"
                    onClick={async () => {
                      const res = await deleteHeartbeatMonitor(m.id);
                      if (res.ok) setMonitors((p) => p.filter((x) => x.id !== m.id));
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>

              <div className="text-muted-foreground flex flex-wrap gap-4">
                <span>Interval: {m.expected_interval_minutes}m (+{m.grace_minutes}m grace)</span>
                <span>Last ping: {m.last_ping_at ? new Date(m.last_ping_at).toLocaleString() : "Never"}</span>
                {st.nextExpected && <span>Next expected: {st.nextExpected}</span>}
              </div>

              <div className="flex items-center gap-2">
                <code className="flex-1 rounded bg-muted px-3 py-1.5 font-mono truncate">{pingUrl}</code>
                <Button size="sm" variant="outline" onClick={() => copy(m.id, pingUrl)}>
                  <Copy className="h-3 w-3 mr-1" /> {copiedId === m.id ? "Copied" : "Copy"}
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <pre className="rounded bg-muted/50 p-2 font-mono text-[10px] overflow-x-auto">{curlCmd}</pre>
                <pre className="rounded bg-muted/50 p-2 font-mono text-[10px] overflow-x-auto">{nodeCmd}</pre>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
