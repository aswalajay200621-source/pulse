/**
 * Health-Check Endpoint Support
 *
 * Extends the existing monitoring engine to also check a user-defined
 * health path (e.g. /api/health) with SSRF-safe fetching.
 * Applies the same 3-consecutive-failure rule before alerting.
 */

import { validateApplicationUrl } from "@/lib/security/url-validator";
import { isHumanCheck, readText, safeFetch } from "@/lib/security/safe-http";
import { scrubString } from "@/lib/errors/scrubber";
import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyOwner } from "@/lib/alerts/notify-owner";
import { outageAftermath } from "@/lib/alerts/outage";
import { recentUpdateHint } from "@/lib/updates/track";
import { explainBackendFailure } from "@/lib/plain-words";

export interface HealthCheckResult {
  status: "healthy" | "unhealthy" | "timeout" | "error";
  statusCode: number | null;
  responseExcerpt: string | null;
  errorMessage: string | null;
  /** The hosting's protection answered instead of the backend, so this says nothing about the backend. */
  blocked?: boolean;
}

const HC_TIMEOUT_MS = 10000;
const MAX_EXCERPT_BYTES = 500;
const CONSECUTIVE_FAILURES_FOR_ALERT = 3;

/** Validate that a health check path or full URL is safe */
export function validateHealthCheckPath(input: string): { valid: boolean; error?: string } {
  if (!input) return { valid: false, error: "Health check URL or path is required." };
  const trimmed = input.trim();
  if (trimmed.length > 500) return { valid: false, error: "URL or path is too long." };

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { valid: false, error: "The address must start with http:// or https://." };
      }
      return { valid: true };
    } catch {
      return { valid: false, error: "Invalid health check URL." };
    }
  }

  if (!trimmed.startsWith("/")) return { valid: false, error: "Start with / (like /api/health) or enter a full https:// address." };
  if (trimmed.includes("?") || trimmed.includes("#") || trimmed.includes("://")) {
    return { valid: false, error: "Relative path cannot contain query strings or fragments." };
  }
  if (!/^[a-zA-Z0-9\-_/.]+$/.test(trimmed)) {
    return { valid: false, error: "Path contains invalid characters." };
  }
  return { valid: true };
}

/** Sites often answer any address with their normal web page. That is not a health check. */
export function isWebPage(contentType: string | null, body: string): boolean {
  return (contentType || "").toLowerCase().includes("text/html") || /^\s*<(?:!doctype|html)/i.test(body);
}

/**
 * Perform an SSRF-safe health check request.
 * Accepts either a full URL (e.g. https://api.example.com/api/health) or a relative path.
 * Treats 404 or HTML responses as "Health check not set up correctly".
 */
export async function runHealthCheck(
  baseUrl: string,
  healthPathOrUrl: string
): Promise<HealthCheckResult> {
  let fullUrl: string;
  try {
    const trimmed = healthPathOrUrl.trim();
    fullUrl = trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? trimmed
      : new URL(trimmed, baseUrl).toString();
  } catch {
    return { status: "error", statusCode: null, responseExcerpt: null, errorMessage: "Invalid health check URL." };
  }

  const validation = await validateApplicationUrl(fullUrl);
  if (!validation.valid || !validation.normalizedUrl) {
    return { status: "error", statusCode: null, responseExcerpt: null, errorMessage: validation.error || "URL blocked by security check." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HC_TIMEOUT_MS);

  try {
    const response = await safeFetch(validation.normalizedUrl, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent": "PulseHealthCheck/1.0 (+https://pulse.monitor)",
        Accept: "application/json,text/plain,*/*;q=0.8",
      },
    });

    clearTimeout(timer);

    if (isHumanCheck(response.headers)) {
      response.body?.cancel().catch(() => {});
      return { status: "error", statusCode: response.status, responseExcerpt: null, errorMessage: "Your hosting's protection didn't let Pulse in", blocked: true };
    }

    const bodyText = await readText(response, 256_000);
    const rawExcerpt = bodyText.slice(0, MAX_EXCERPT_BYTES);
    const responseExcerpt = scrubString(rawExcerpt);

    // 404 or HTML page means health check is not set up properly
    if (response.status === 404 || isWebPage(response.headers.get("content-type"), bodyText)) {
      return {
        status: "unhealthy",
        statusCode: response.status,
        responseExcerpt,
        errorMessage: explainBackendFailure(response.status, bodyText),
      };
    }

    if (response.status >= 200 && response.status < 300) {
      try {
        const json = JSON.parse(bodyText);
        if (json.status === "error" || json.ok === false || json.database === "unreachable") {
          return { status: "unhealthy", statusCode: response.status, responseExcerpt, errorMessage: explainBackendFailure(response.status, bodyText) };
        }
      } catch {
        // Non-JSON 2xx (e.g. "ok") is fine
      }
      return { status: "healthy", statusCode: response.status, responseExcerpt, errorMessage: null };
    }

    return {
      status: "unhealthy",
      statusCode: response.status,
      responseExcerpt,
      errorMessage: explainBackendFailure(response.status, bodyText),
    };
  } catch (err: unknown) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && (err.name === "AbortError" || err.message.includes("aborted"));
    return {
      status: isTimeout ? "timeout" : "error",
      statusCode: null,
      responseExcerpt: null,
      errorMessage: isTimeout ? "No response after 10 seconds" : "Pulse couldn't reach your backend",
    };
  }
}

/**
 * Record a health check result and apply the 3-consecutive-failure rule.
 * Inserts into health_check_results and manages health_check_incidents.
 * Failure of this function must NOT throw — called from monitoring job.
 */
export async function recordHealthCheckResult(
  supabaseAdmin: SupabaseClient,
  app: { id: string; user_id: string; name: string; url: string },
  result: HealthCheckResult,
  healthPath: string
): Promise<void> {
  if (result.blocked) return; // nothing learned: no false alarm, no false "all good"
  const { id: applicationId, user_id: userId, name: appName } = app;
  try {
    await supabaseAdmin.from("health_check_results").insert({
      application_id: applicationId,
      status: result.status,
      status_code: result.statusCode,
      response_excerpt: result.responseExcerpt,
      error_message: result.errorMessage,
    });

    // Check for existing open incident
    const { data: openIncident } = await supabaseAdmin
      .from("health_check_incidents")
      .select("id, started_at")
      .eq("application_id", applicationId)
      .eq("status", "open")
      .maybeSingle();

    if (result.status === "healthy") {
      // Recovery: resolve open incident
      if (openIncident) {
        await supabaseAdmin
          .from("health_check_incidents")
          .update({ status: "resolved", resolved_at: new Date().toISOString() })
          .eq("id", openIncident.id);

        const { ok } = await notifyOwner(supabaseAdmin, {
          user_id: userId,
          application_id: applicationId,
          severity: "low",
          title: `${appName}: backend and database are working again`,
          description: `Pulse checked your backend and database and got a normal answer.${await outageAftermath(supabaseAdmin, applicationId, openIncident.started_at)}`,
          tab: "health-check",
        }, app);
        // Not saved: leave it open, so the next check tells the owner it's over
        if (!ok) await supabaseAdmin.from("health_check_incidents").update({ status: "open", resolved_at: null }).eq("id", openIncident.id);
      }
      return;
    }

    if (openIncident) return; // already alerted

    // Check 3 consecutive failures
    const { data: recent } = await supabaseAdmin
      .from("health_check_results")
      .select("status")
      .eq("application_id", applicationId)
      .order("checked_at", { ascending: false })
      .limit(CONSECUTIVE_FAILURES_FOR_ALERT);

    if (
      recent &&
      recent.length >= CONSECUTIVE_FAILURES_FOR_ALERT &&
      recent.every((r) => r.status !== "healthy")
    ) {
      const { data: incident, error: incErr } = await supabaseAdmin.from("health_check_incidents").insert({
        application_id: applicationId,
        user_id: userId,
        status: "open",
        consecutive_failures: CONSECUTIVE_FAILURES_FOR_ALERT,
        last_error: result.errorMessage || "Health check failed",
      }).select("id").single();

      if (!incErr) {
        // "database is paused or down" or "database is probably paused or down"
        const databaseDown = result.errorMessage?.match(/database is (?:probably )?paused or down/)?.[0];
        const { ok } = await notifyOwner(supabaseAdmin, {
          user_id: userId,
          application_id: applicationId,
          severity: "high",
          title: databaseDown ? `${appName}: the ${databaseDown}` : `${appName}: backend or database not working`,
          description: `The backend check (${healthPath}) failed ${CONSECUTIVE_FAILURES_FOR_ALERT} times in a row. Reason: ${result.errorMessage || "unknown"}. ${databaseDown ? "Logging in, saving and loading data may not work. What to do: open your database provider (for example Supabase) and restore or restart the database." : "Parts of your app may not work."}${await recentUpdateHint(supabaseAdmin, applicationId)}`,
          tab: "health-check",
        }, app);
        // Not saved: forget it, so the next failed check tries to alert again
        if (!ok) await supabaseAdmin.from("health_check_incidents").delete().eq("id", incident.id);
      }
    }
  } catch {
    // Swallow — must not break monitoring run
  }
}
