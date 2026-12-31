/**
 * Per-IP fixed-window rate limit for public endpoints, shared across all serverless
 * instances via Supabase (migration 20_public_rate_limits.sql). Server-only.
 * Falls back to a per-instance in-memory limit if the table/RPC is unavailable.
 */
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export type PublicRateLimitBucket = "status" | "badge" | "heartbeat" | "test-alert" | "scan" | "expert" | "check-now" | "check-dates" | "bounty";

const memoryHits = new Map<string, { count: number; resetAt: number }>();

function checkInMemory(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = memoryHits.get(key);
  if (!entry || now > entry.resetAt) {
    memoryHits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

/** Returns true if the request is allowed. */
export async function checkPublicRateLimit(
  bucket: PublicRateLimitBucket,
  ip: string,
  maxRequests = 60,
  windowMs = 60_000
): Promise<boolean> {
  const ipHash = crypto.createHash("sha256").update(ip || "unknown").digest("hex");
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs).toISOString();

  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase.rpc("hit_public_rate_limit", {
      p_bucket: bucket,
      p_ip_hash: ipHash,
      p_window: windowStart,
    });
    if (!error && typeof data === "number") {
      return data <= maxRequests;
    }
  } catch {
    // fall through to in-memory limit
  }

  return checkInMemory(`${bucket}:${ipHash}`, maxRequests, windowMs);
}
