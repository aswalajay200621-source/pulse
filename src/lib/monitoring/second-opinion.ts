import { appBaseUrl } from "@/lib/alerts/create";
import type { SafeCheckResult } from "./engine";

/** Can the site be opened from another country? null = couldn't ask, so the first answer stands. */
export async function secondOpinion(url: string): Promise<boolean | null> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return null;
  try {
    const res = await fetch(`${appBaseUrl()}/api/probe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ url }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const data = res.ok ? await res.json() : null;
    // The same place twice isn't a second opinion
    if (data?.region && data.region === process.env.VERCEL_REGION) return null;
    return typeof data?.up === "boolean" ? data.up : null;
  } catch {
    return null;
  }
}

/** "Down" only counts when the other country can't open the site either. */
export function weighOpinions(result: SafeCheckResult, elsewhere: boolean | null): SafeCheckResult {
  if (result.ok || elsewhere === null) return result;
  if (!elsewhere) return { ...result, failedElsewhere: true };
  return {
    ...result,
    ok: true,
    status: "degraded",
    responseTimeMs: null,
    isSlow: false,
    errorMessage: "It opens from the United States, but not from India right now",
  };
}
