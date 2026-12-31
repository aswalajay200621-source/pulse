import { describeStatusCode } from "@/lib/plain-words";
import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyOwner } from "@/lib/alerts/notify-owner";
import { recentUpdateHint } from "@/lib/updates/track";
import { decryptFlowPassword } from "@/lib/security/flow-check-crypto";
import { validateApplicationUrl } from "@/lib/security/url-validator";
import { publicFetch, readText } from "@/lib/security/safe-http";

const BATCH_LIMIT = 20;
// Every 30 minutes. A little less here, so the scheduler doesn't slip past it.
const MIN_GAP_MS = 28 * 60 * 1000;
/** Alert on the 3rd failure in a row, so one slow answer doesn't wake anyone up */
export const FAILURES_BEFORE_ALERT = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_EXCERPT_CHARS = 200;

function scrubSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[REDACTED]")
    .slice(0, MAX_EXCERPT_CHARS);
}

async function sendSingleFlowRequest(params: {
  loginUrl: string;
  verifiedHost: string;
  contentType: "json" | "form";
  emailField: string;
  passwordField: string;
  testEmail: string;
  password: string;
  expectedStatus: number;
}): Promise<{ ok: boolean; status: number | null; bodyText: string; error?: string }> {
  let currentUrl = params.loginUrl;
  const maxRedirects = 3;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const val = await validateApplicationUrl(currentUrl);
    if (!val.valid || !val.normalizedUrl) {
      return { ok: false, status: null, bodyText: "", error: "Blocked unsafe URL" };
    }

    const host = new URL(val.normalizedUrl).hostname.toLowerCase();
    if (host !== params.verifiedHost) {
      return {
        ok: false,
        status: null,
        bodyText: "",
        error: "Redirect off verified domain blocked",
      };
    }

    const body =
      params.contentType === "form"
        ? new URLSearchParams({
            [params.emailField]: params.testEmail,
            [params.passwordField]: params.password,
          }).toString()
        : JSON.stringify({
            [params.emailField]: params.testEmail,
            [params.passwordField]: params.password,
          });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await publicFetch(val.normalizedUrl, {
        method: "POST",
        headers: {
          "Content-Type":
            params.contentType === "form"
              ? "application/x-www-form-urlencoded"
              : "application/json",
          "User-Agent": "PulseFlowCheck/1.0",
        },
        body,
        signal: controller.signal,
      });

      // Many login forms answer success with a redirect: if that's what the owner expects, stop here
      if (res.status >= 300 && res.status < 400 && res.status === params.expectedStatus) {
        return { ok: true, status: res.status, bodyText: "" };
      }

      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get("location");
        if (!loc) return { ok: true, status: res.status, bodyText: "" };
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      const text = await readText(res, MAX_RESPONSE_BYTES);
      return { ok: true, status: res.status, bodyText: text };
    } catch {
      return { ok: false, status: null, bodyText: "", error: "Request failed or timed out" };
    } finally {
      // After the body too: a server that never finishes its answer must not hang the run
      clearTimeout(timer);
    }
  }

  return { ok: false, status: null, bodyText: "", error: "Too many redirects" };
}

/** What to tell the owner after a run: nothing, "failing" (once per outage) or "recovered". */
export function flowAlertFor(previousFailures: number, passed: boolean): "failing" | "recovered" | null {
  if (passed) return previousFailures >= FAILURES_BEFORE_ALERT ? "recovered" : null;
  return previousFailures + 1 === FAILURES_BEFORE_ALERT ? "failing" : null;
}

/** Test the logins that are due. Skips apps in maintenance. */
export async function runDueFlowChecks(
  admin: SupabaseClient<any, any, any>,
  maintenance: Set<string>
): Promise<{ processed: number; error?: string }> {
  const cutoff = new Date(Date.now() - MIN_GAP_MS).toISOString();
  const { data: checks, error } = await admin
    .from("flow_checks")
    .select(
      "id, user_id, application_id, name, login_url, content_type, email_field, password_field, test_email, encrypted_password, iv, auth_tag, expected_status, expected_text, last_run_at, consecutive_failures, applications!inner(name, url)"
    )
    .eq("enabled", true)
    .not("encrypted_password", "is", null)
    .or(`last_run_at.is.null,last_run_at.lt.${cutoff}`)
    .order("last_run_at", { ascending: true, nullsFirst: true })
    .limit(BATCH_LIMIT + maintenance.size);
  if (error) return { processed: 0, error: error.message };

  // Only for websites whose owner proved they own them. A changed address forgets that proof
  // (see migration 31), so a login check can never be pointed at someone else's site.
  const { data: proven, error: provenError } = await admin
    .from("domain_verifications")
    .select("application_id")
    .in("application_id", (checks || []).map((c) => c.application_id))
    .not("verified_at", "is", null);
  if (provenError) return { processed: 0, error: provenError.message };
  const owned = new Set((proven || []).map((p) => p.application_id));

  const due = (checks || [])
    .filter((c) => owned.has(c.application_id))
    .filter((c) => !maintenance.has(`${c.application_id}:${c.user_id}`))
    .slice(0, BATCH_LIMIT);
  const results = await Promise.allSettled(due.map((c) => runOne(admin, c)));
  for (const r of results) {
    if (r.status === "rejected") console.error("[FlowChecks] Run failed:", r.reason instanceof Error ? r.reason.message : "unknown");
  }
  return { processed: results.filter((r) => r.status === "fulfilled" && r.value).length };
}

async function runOne(admin: SupabaseClient<any, any, any>, check: any): Promise<boolean> {
  const app = check.applications as { name: string; url: string } | null;
  if (!app?.url) return false;

  // Claim it, so two overlapping runs never test the same login twice
  let claim = admin.from("flow_checks").update({ last_run_at: new Date().toISOString() }).eq("id", check.id);
  claim = check.last_run_at ? claim.eq("last_run_at", check.last_run_at) : claim.is("last_run_at", null);
  const { data: claimed } = await claim.select("id");
  if (!claimed?.length) return false;

  let password: string;
  try {
    password = decryptFlowPassword({
      encryptedPassword: check.encrypted_password,
      iv: check.iv,
      authTag: check.auth_tag,
    });
  } catch {
    console.error("[FlowChecks] Could not decrypt the saved test password for check", check.id);
    return false;
  }

  const start = Date.now();
  const result = await sendSingleFlowRequest({
    loginUrl: check.login_url,
    verifiedHost: new URL(app.url).hostname.toLowerCase(),
    contentType: check.content_type as "json" | "form",
    emailField: check.email_field,
    passwordField: check.password_field,
    testEmail: check.test_email,
    password,
    expectedStatus: check.expected_status,
  });

  const statusMatches = result.status === check.expected_status;
  const textMatches = !check.expected_text || result.bodyText.includes(check.expected_text);
  const passed = result.ok && statusMatches && textMatches;

  await admin.from("flow_check_results").insert({
    flow_check_id: check.id,
    user_id: check.user_id,
    ok: passed,
    status_code: result.status,
    duration_ms: Date.now() - start,
    excerpt: result.error ? result.error : scrubSecrets(result.bodyText || `${result.status == null ? "No answer" : describeStatusCode(result.status)}`),
  });

  const previous = check.consecutive_failures || 0;
  const kind = flowAlertFor(previous, passed);
  let failures = passed ? 0 : previous + 1;
  if (kind) {
    // The app's response text is left out on purpose: it could hold private data
    const reason = result.error
      ? result.error
      : !statusMatches
        ? result.status == null ? "the login page didn't answer" : describeStatusCode(result.status).replace(/^./, (c) => c.toLowerCase())
        : "the page answered, but the text you asked us to look for was missing";
    const { ok } = await notifyOwner(
      admin,
      {
        user_id: check.user_id,
        application_id: check.application_id,
        severity: kind === "failing" ? "high" : "low",
        title: kind === "failing" ? `Login check failing: ${check.name}` : `Login check is working again: ${check.name}`,
        description:
          kind === "failing"
            ? `The test login failed ${FAILURES_BEFORE_ALERT} times in a row: ${reason}. Your users may not be able to sign in.${await recentUpdateHint(admin, check.application_id)}`
            : "The test login succeeded again.",
        tab: "login-check",
        sideEffect: kind === "failing",
      },
      app
    );
    // Not saved: stay one below the limit so the next failure tries again
    if (!ok && kind === "failing") failures = previous;
  }

  await admin
    .from("flow_checks")
    .update({ last_status: passed ? "ok" : "failing", consecutive_failures: failures })
    .eq("id", check.id);
  return true;
}
