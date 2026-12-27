export type HeartbeatState = "paused" | "waiting" | "healthy" | "late" | "missed" | "failed";

export interface HeartbeatTiming {
  status: string;
  last_ping_at: string | null;
  expected_interval_minutes: number;
  grace_minutes: number;
}

/**
 * Stored status: "waiting" (new or just resumed), "up", "failed" (the last run went wrong),
 * "down" (missed and alerted), "paused".
 * "late" and "missed" depend on the clock. The dashboard and the alerts both use this function.
 */
export function heartbeatState(m: HeartbeatTiming, nowMs: number = Date.now()): HeartbeatState {
  if (m.status === "paused") return "paused";
  if (m.status === "waiting" || !m.last_ping_at) return "waiting";
  const dueMs = new Date(m.last_ping_at).getTime() + m.expected_interval_minutes * 60_000;
  if (nowMs > dueMs + m.grace_minutes * 60_000) return "missed";
  if (m.status === "failed") return "failed";
  return nowMs <= dueMs ? "healthy" : "late";
}
