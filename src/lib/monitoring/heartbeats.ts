import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyOwner } from "@/lib/alerts/notify-owner";
import { heartbeatState } from "./heartbeat-state";

export function formatMinutes(total: number): string {
  const m = Math.max(1, Math.round(total));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (m < 60) return unit(m, "minute");
  if (m < 1440) return unit(Math.floor(m / 60), "hour") + (m % 60 ? ` ${unit(m % 60, "minute")}` : "");
  const hours = Math.floor((m % 1440) / 60);
  return unit(Math.floor(m / 1440), "day") + (hours ? ` ${unit(hours, "hour")}` : "");
}

type AppInfo = { name: string; url: string };

/** Alert once for every heartbeat that stopped. Skips apps in maintenance. */
export async function checkMissedHeartbeats(
  admin: SupabaseClient<any, any, any>,
  maintenance: Set<string>,
  nowMs: number = Date.now()
): Promise<number> {
  const { data, error } = await admin
    .from("heartbeat_monitors")
    .select("id, application_id, user_id, name, status, last_ping_at, expected_interval_minutes, grace_minutes, applications!inner(name, url)")
    .in("status", ["up", "failed"])
    .order("last_ping_at", { ascending: true })
    .limit(1000);
  if (error) {
    console.error("[Heartbeats] Lookup failed:", error.message);
    return 0;
  }

  const missed = (data || []).filter(
    (m) => heartbeatState(m, nowMs) === "missed" && !maintenance.has(`${m.application_id}:${m.user_id}`)
  );
  let alerted = 0;
  for (let i = 0; i < missed.length; i += 10) {
    const results = await Promise.allSettled(
      missed.slice(i, i + 10).map(async (m) => {
        // Claim it first: matches nothing if a ping just arrived or another run got here before us
        const { data: claimed } = await admin
          .from("heartbeat_monitors")
          .update({ status: "down" })
          .eq("id", m.id)
          .eq("status", m.status)
          .eq("last_ping_at", m.last_ping_at)
          .select("id");
        if (!claimed?.length) return false;

        const app = m.applications as unknown as AppInfo;
        const silent = formatMinutes((nowMs - new Date(m.last_ping_at).getTime()) / 60_000);
        const { ok } = await notifyOwner(
          admin,
          {
            user_id: m.user_id,
            application_id: m.application_id,
            severity: "high",
            title: `Scheduled job didn't run: ${m.name}`,
            description: `"${m.name}" should run every ${formatMinutes(m.expected_interval_minutes)}, but Pulse last heard from it ${silent} ago. Check that it is still running.`,
          },
          app
        );
        // Not saved: put it back so the next run tries again
        if (!ok) await admin.from("heartbeat_monitors").update({ status: m.status }).eq("id", m.id).eq("status", "down");
        return ok;
      })
    );
    alerted += results.filter((r) => r.status === "fulfilled" && r.value).length;
  }
  return alerted;
}

type Monitor = { application_id: string; user_id: string; name: string };

/** The job said itself that it went wrong. Called once, when a working job starts failing. */
export async function alertJobFailed(admin: SupabaseClient<any, any, any>, monitor: Monitor, note: string | null): Promise<void> {
  const { data: app } = await admin.from("applications").select("name, url").eq("id", monitor.application_id).maybeSingle();
  if (!app) return;
  await notifyOwner(
    admin,
    {
      user_id: monitor.user_id,
      application_id: monitor.application_id,
      severity: "high",
      title: `Scheduled job failed: ${monitor.name}`,
      description: `"${monitor.name}" ran, but it didn't finish its work.${note ? ` It said: ${note}` : ""} Pulse tells you when it works again.`,
      tab: "heartbeat",
    },
    app
  );
}

/** The first good run after a failed one. */
export async function alertJobWorksAgain(admin: SupabaseClient<any, any, any>, monitor: Monitor): Promise<void> {
  const { data: app } = await admin.from("applications").select("name, url").eq("id", monitor.application_id).maybeSingle();
  if (!app) return;
  await notifyOwner(
    admin,
    {
      user_id: monitor.user_id,
      application_id: monitor.application_id,
      severity: "low",
      title: `Scheduled job works again: ${monitor.name}`,
      description: `"${monitor.name}" just finished without problems.`,
      tab: "heartbeat",
    },
    app
  );
}

/** Tell the owner a heartbeat they were alerted about is pinging again. */
export async function alertHeartbeatRecovered(
  admin: SupabaseClient<any, any, any>,
  monitor: { application_id: string; user_id: string; name: string; last_ping_at: string | null },
  nowMs: number = Date.now()
): Promise<void> {
  const { data: app } = await admin.from("applications").select("name, url").eq("id", monitor.application_id).maybeSingle();
  if (!app) return;
  const gap = monitor.last_ping_at ? formatMinutes((nowMs - new Date(monitor.last_ping_at).getTime()) / 60_000) : null;
  await notifyOwner(
    admin,
    {
      user_id: monitor.user_id,
      application_id: monitor.application_id,
      severity: "low",
      title: `Scheduled job is running again: ${monitor.name}`,
      description: `"${monitor.name}" is running again${gap ? ` after ${gap} of silence` : ""}.`,
    },
    app
  );
}
