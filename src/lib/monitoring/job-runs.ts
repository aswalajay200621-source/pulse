import type { SupabaseClient } from "@supabase/supabase-js";
import { scrubSecrets } from "@/lib/errors/scrubber";

export interface JobRun {
  id: string;
  started_at: string | null;
  finished_at: string | null;
  ok: boolean | null;
  note: string | null;
}

export type RunPhase = "start" | "done" | "failed";

/** What a job tells Pulse: ?state=start, ?state=failed&note=..., or nothing extra when it went well. */
export function readRun(address: string): { phase: RunPhase; note: string | null } {
  const q = new URL(address).searchParams;
  const state = (q.get("state") ?? "").toLowerCase();
  const phase: RunPhase = state === "start" ? "start" : state === "failed" || state === "fail" ? "failed" : "done";
  // eslint-disable-next-line no-control-regex
  const note = scrubSecrets((q.get("note") ?? "").slice(0, 1000)).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 200);
  return { phase, note: phase === "failed" && note ? note : null };
}

/** A start older than this belongs to a run that never reported back. */
const LONGEST_RUN_MS = 24 * 60 * 60_000;

/** Keeps the history. Never throws: a job's report must count even when its history can't be saved. */
export async function recordRun(admin: SupabaseClient<any, any, any>, monitor: { id: string; user_id: string }, phase: RunPhase, note: string | null, nowMs: number = Date.now()): Promise<void> {
  try {
    const now = new Date(nowMs).toISOString();
    if (phase === "start") {
      await admin.from("heartbeat_runs").insert({ monitor_id: monitor.id, user_id: monitor.user_id, started_at: now });
      return;
    }
    const result = { finished_at: now, ok: phase === "done", note };
    const { data: open } = await admin
      .from("heartbeat_runs")
      .select("id")
      .eq("monitor_id", monitor.id)
      .is("finished_at", null)
      .gte("started_at", new Date(nowMs - LONGEST_RUN_MS).toISOString())
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (open) await admin.from("heartbeat_runs").update(result).eq("id", open.id);
    else await admin.from("heartbeat_runs").insert({ monitor_id: monitor.id, user_id: monitor.user_id, ...result });
  } catch (err) {
    console.error("[Heartbeats] Run not saved:", err instanceof Error ? err.message : "unknown");
  }
}

export function runLength(run: Pick<JobRun, "started_at" | "finished_at">): string | null {
  if (!run.started_at || !run.finished_at) return null;
  const s = Math.max(0, (new Date(run.finished_at).getTime() - new Date(run.started_at).getTime()) / 1000);
  if (s < 1) return "under a second";
  if (s < 60) return `${Math.round(s)} ${Math.round(s) === 1 ? "second" : "seconds"}`;
  const m = Math.floor(s / 60), rest = Math.round(s % 60);
  if (m < 60) return `${m} min${rest ? ` ${rest} s` : ""}`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
