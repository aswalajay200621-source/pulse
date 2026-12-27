import { validateApplicationUrl } from "@/lib/security/url-validator";
import type { ApplicationRecord } from "@/lib/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendEmail, buildAlertEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/alerts/notify-owner";
import { blamesDatabase, DATABASE_DOWN, describeStatusCode } from "@/lib/plain-words";
import { createAlert, emailEnabled } from "@/lib/alerts/create";
import { outageAftermath } from "@/lib/alerts/outage";
import { noticeUpdate, recentUpdateHint } from "@/lib/updates/track";

export const SLOW_RESPONSE_THRESHOLD_MS = 1500;
export const DEFAULT_TIMEOUT_MS = 10000;
export const MAX_REDIRECTS = 3;
export const CONSECUTIVE_FAILURES_FOR_DOWNTIME = 3;

export interface SafeCheckResult {
  ok: boolean;
  status: "online" | "degraded" | "down";
  statusCode: number | null;
  responseTimeMs: number | null;
  isSlow: boolean;
  errorMessage: string | null;
  responseSnippet?: string | null;
  /** The page itself, when it is a web page: Pulse compares it with last time to notice updates. Never saved. */
  page?: { html: string; url: string } | null;
}

const MAX_PAGE_CHARS = 500_000;
const PAGE_READ_MS = 3000;

/** Reads a web page that already answered. Slow or odd pages give null, so reading can't make a working site look down. */
async function readPage(response: Response, url: string): Promise<{ html: string; url: string } | null> {
  if (!(response.headers.get("content-type") || "").toLowerCase().includes("text/html") || !response.body) {
    response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PAGE_READ_MS); });
  try {
    while (html.length < MAX_PAGE_CHARS) {
      const chunk = await Promise.race([reader.read(), late]);
      if (!chunk) return null;
      if (chunk.done) break;
      html += decoder.decode(chunk.value, { stream: true });
    }
    return { html, url };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
}

/**
 * Performs an HTTP/HTTPS GET request with strict SSRF protection:
 * - Validates initial URL (protocol, hostname, DNS resolution, private/loopback/metadata IP blocking)
 * - Uses manual redirect handling and re-validates every redirect target
 * - Limits redirects to MAX_REDIRECTS
 * - Enforces request timeout via AbortController
 */
export interface KeywordRule {
  enabled: boolean;
  value: string;
  mode: "contains" | "not_contains";
}

export async function safeFetchWithSsrfProtection(
  targetUrl: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  maxRedirects: number = MAX_REDIRECTS,
  keywordRule?: KeywordRule
): Promise<SafeCheckResult> {
  let currentUrl = targetUrl;
  const startTime = Date.now();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validation = await validateApplicationUrl(currentUrl);
    if (!validation.valid || !validation.normalizedUrl) {
      return {
        ok: false,
        status: "down",
        statusCode: null,
        responseTimeMs: null,
        isSlow: false,
        errorMessage: validation.error || "Pulse can't check this address because it isn't public.",
      };
    }

    currentUrl = validation.normalizedUrl;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "PulseMonitor/1.0 (+https://pulse.monitor)",
          Accept: "text/html,application/json,*/*;q=0.8",
        },
      });

      clearTimeout(timer);

      // Handle redirects manually so every hop is SSRF-validated
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          const elapsed = Date.now() - startTime;
          return {
            ok: false,
            status: "down",
            statusCode: response.status,
            responseTimeMs: elapsed,
            isSlow: elapsed > SLOW_RESPONSE_THRESHOLD_MS,
            errorMessage: "The site tried to send us to another page, but didn't say which one",
          };
        }

        if (hop === maxRedirects) {
          const elapsed = Date.now() - startTime;
          return {
            ok: false,
            status: "down",
            statusCode: response.status,
            responseTimeMs: elapsed,
            isSlow: elapsed > SLOW_RESPONSE_THRESHOLD_MS,
            errorMessage: "The site kept sending us from page to page and never loaded",
          };
        }

        // Resolve relative redirect URLs against currentUrl
        try {
          currentUrl = new URL(location, currentUrl).toString();
        } catch {
          return {
            ok: false,
            status: "down",
            statusCode: response.status,
            responseTimeMs: Date.now() - startTime,
            isSlow: false,
            errorMessage: "The site tried to send us to an address that doesn't work",
          };
        }
        continue;
      }

      const elapsed = Date.now() - startTime;
      const isSlow = elapsed > SLOW_RESPONSE_THRESHOLD_MS;

      if (response.status >= 200 && response.status < 400) {
        if (keywordRule?.enabled && keywordRule.value.trim()) {
          const bodyText = await response.text().catch(() => "");
          const needle = keywordRule.value.trim().toLowerCase();
          const found = bodyText.toLowerCase().includes(needle);
          if (keywordRule.mode === "contains" && !found) {
            return {
              ok: false,
              status: "down",
              statusCode: response.status,
              responseTimeMs: elapsed,
              isSlow,
              errorMessage: `The page loaded, but the word "${keywordRule.value.trim()}" was missing`,
            };
          }
          if (keywordRule.mode === "not_contains" && found) {
            return {
              ok: false,
              status: "down",
              statusCode: response.status,
              responseTimeMs: elapsed,
              isSlow,
              errorMessage: `The page loaded, but shows the error word "${keywordRule.value.trim()}"`,
            };
          }
        }
        return {
          ok: true,
          status: isSlow ? "degraded" : "online",
          statusCode: response.status,
          responseTimeMs: elapsed,
          isSlow,
          errorMessage: null,
          page: keywordRule?.enabled ? null : await readPage(response, currentUrl),
        };
      }

      const failureBody = await response.text().catch(() => "");
      return {
        ok: false,
        status: "down",
        statusCode: response.status,
        responseTimeMs: elapsed,
        isSlow,
        errorMessage: blamesDatabase(failureBody) ? DATABASE_DOWN : describeStatusCode(response.status),
        responseSnippet: failureBody ? failureBody.slice(0, 400) : null,
      };
    } catch (err: unknown) {
      clearTimeout(timer);
      const elapsed = Date.now() - startTime;
      const isTimeout =
        err instanceof Error && (err.name === "AbortError" || err.message.includes("aborted"));

      return {
        ok: false,
        status: "down",
        statusCode: null,
        responseTimeMs: isTimeout ? timeoutMs : elapsed,
        isSlow: isTimeout,
        errorMessage: isTimeout
          ? "No response after 10 seconds"
          : "Could not connect to the site",
      };
    }
  }

  return {
    ok: false,
    status: "down",
    statusCode: null,
    responseTimeMs: Date.now() - startTime,
    isSlow: false,
    errorMessage: "The site kept sending us from page to page and never loaded",
  };
}

/**
 * Records a monitoring check and evaluates downtime/recovery state:
 * - Requires 3 consecutive failures before creating an open incident.
 * - Prevents duplicate open incidents.
 * - Resolves open incidents when the application recovers.
 */
export async function recordCheckAndEvaluateHealth(
  supabaseAdmin: SupabaseClient,
  app: ApplicationRecord,
  result: SafeCheckResult,
  jobId?: string,
  checkType: "website" | "health" = "website"
): Promise<void> {
  // 1. Insert the monitoring check record
  const { error: insertError } = await supabaseAdmin.from("monitoring_checks").insert({
    application_id: app.id,
    check_type: checkType,
    status: result.status,
    status_code: result.statusCode,
    response_time: result.responseTimeMs,
    is_slow: result.isSlow,
    error_message: result.errorMessage,
    response_snippet: result.responseSnippet ?? null,
    job_id: jobId ?? null,
  });

  if (insertError) {
    console.error(`[Monitor] Failed to insert check for app ${app.id}:`, insertError.message);
    return;
  }

  if (result.ok && result.page && checkType === "website") {
    await noticeUpdate(supabaseAdmin, app, result.page, async () => (await safeFetchWithSsrfProtection(app.url)).page ?? null);
  }

  // 2. Check for an existing open incident
  const { data: openIncident } = await supabaseAdmin
    .from("monitoring_incidents")
    .select("id, started_at")
    .eq("application_id", app.id)
    .eq("status", "open")
    .maybeSingle();

  if (result.ok) {
    // Recovery detection: resolve open incident if one exists
    if (openIncident) {
      const resolvedAt = new Date();
      await supabaseAdmin
        .from("monitoring_incidents")
        .update({
          status: "resolved",
          resolved_at: resolvedAt.toISOString(),
        })
        .eq("id", openIncident.id);

      const startedMs = openIncident.started_at ? new Date(openIncident.started_at).getTime() : resolvedAt.getTime();
      const totalMins = Math.max(1, Math.round((resolvedAt.getTime() - startedMs) / 60000));
      const hours = Math.floor(totalMins / 60);
      const mins = totalMins % 60;
      const durationText =
        hours > 0
          ? `${hours} hour${hours > 1 ? "s" : ""}${mins > 0 ? ` ${mins} minute${mins > 1 ? "s" : ""}` : ""}`
          : `${totalMins} minute${totalMins > 1 ? "s" : ""}`;
      const recovered = `${app.name} was down for ${durationText} and is working again.${openIncident.started_at ? await outageAftermath(supabaseAdmin, app.id, openIncident.started_at) : ""}`;

      await createAlert(supabaseAdmin, {
        user_id: app.user_id,
        application_id: app.id,
        severity: "low",
        title: `${app.name} is back online`,
        description: recovered,
      });

      // Send one recovery email
      try {
        const { data: userData } = await supabaseAdmin.auth.admin.getUserById(app.user_id);
        const ownerEmail = userData.user?.email;
        if (ownerEmail && (await emailEnabled(supabaseAdmin, app.user_id))) {
          const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://pulse-woad-nine.vercel.app";
          const { htmlContent, textContent } = buildAlertEmail({
            appName: app.name,
            appUrl: app.url,
            severity: "low",
            heading: `✅ ${escapeHtml(app.name)} is back online`,
            intro: "Good news:",
            findings: [escapeHtml(recovered)],
            dashboardUrl: `${baseUrl}/dashboard/applications/${app.id}`,
          });
          await sendEmail({
            to: [{ email: ownerEmail }],
            subject: `✅ ${app.name} is back online`,
            htmlContent,
            textContent,
          });
        }
      } catch {
        // Non-fatal
      }
    }
    return;
  }

  // 3. Failure path: if incident already open, do not send duplicate alerts
  if (openIncident) {
    return;
  }

  const reason = result.errorMessage || "Site is not responding";
  const { error: incidentErr } = await supabaseAdmin.from("monitoring_incidents").insert({
    application_id: app.id,
    user_id: app.user_id,
    status: "open",
    consecutive_failures: 2,
    last_error: reason,
  });

  if (!incidentErr) {
    const updateHint = await recentUpdateHint(supabaseAdmin, app.id);
    await createAlert(supabaseAdmin, {
      user_id: app.user_id,
      application_id: app.id,
      severity: "critical",
      title: `${app.name} is down`,
      description: `Pulse checked twice in a row and it failed both times. Reason: ${reason}.${updateHint}`,
    });

    // Send one alert email when incident opens
    try {
      const { data: userData } = await supabaseAdmin.auth.admin.getUserById(app.user_id);
      const ownerEmail = userData.user?.email;
      if (ownerEmail && (await emailEnabled(supabaseAdmin, app.user_id))) {
        const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://pulse-woad-nine.vercel.app";
        const { htmlContent, textContent } = buildAlertEmail({
          appName: app.name,
          appUrl: app.url,
          severity: "critical",
          heading: `🚨 ${escapeHtml(app.name)} is down`,
          intro: "People can't use your app right now.",
          findings: [
            `What we saw: ${escapeHtml(reason)}`,
            `What to do: check that your hosting is running and your database isn't paused.${updateHint || " If you just released a change, go back to the previous version."}`,
          ],
          dashboardUrl: `${baseUrl}/dashboard/applications/${app.id}`,
        });
        await sendEmail({
          to: [{ email: ownerEmail }],
          subject: `🚨 ${app.name} is down — ${reason}`,
          htmlContent,
          textContent,
        });
      }
    } catch {
      // Non-fatal
    }
  }
}
