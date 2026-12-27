"use server";

import { allowsFraming } from "@/lib/security/framing";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { safeFetch } from "@/lib/security/url-validator";
import { isWebPage } from "@/lib/monitoring/health-check";
import { createIngestKey } from "@/app/actions/errors";
import { isBrowserOnly, type Framework } from "@/lib/setup/templates";

export interface SetupInfo {
  key: string;
  pulseOrigin: string;
  appOrigin: string;
}

export interface DetectResult {
  framework: Framework | null;
  installed: boolean;
}

export interface VerifyCheck {
  id: "script" | "browser" | "health" | "server";
  label: string;
  /** null = this kind of site doesn't need it */
  ok: boolean | null;
  detail: string;
}

type Result<T> = { success: true; data: T } | { success: false; error: string };

const BROWSER_FAMILIES = ["Chrome", "Chromium", "Firefox", "Safari", "Edge", "Opera"];
const SERVER_FAMILIES = ["Node.js", "Python", "PHP"];
const MAX_HTML_BYTES = 500_000;

async function getOwnedApp(applicationId: string) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return null;
  const { data: app } = await supabase
    .from("applications")
    .select("id, url")
    .eq("id", applicationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!app) return null;
  let appOrigin: string;
  try {
    appOrigin = new URL(app.url).origin;
  } catch {
    return null;
  }
  return { supabase, user, app, appOrigin };
}

async function getPulseOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "pulse-woad-nine.vercel.app";
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const proto = h.get("x-forwarded-proto") || (local ? "http" : "https");
  return proto + "://" + host;
}

/** Whether the owner's site can be shown in a window inside Pulse. */
export async function canShowApp(applicationId: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const owned = await getOwnedApp(applicationId);
  if (!owned || !owned.app.url.startsWith("https://")) return false;
  try {
    const res = await safeFetch(owned.app.url, { headers: { Accept: "text/html,*/*" }, signal: AbortSignal.timeout(8000), cache: "no-store" });
    await res.body?.cancel();
    return allowsFraming(res.headers, await getPulseOrigin());
  } catch {
    return false;
  }
}

async function fetchText(url: string): Promise<{ status: number; text: string; contentType: string | null; poweredBy: string; server: string; cookies: string } | null> {
  try {
    const res = await safeFetch(url, {
      headers: { "User-Agent": "PulseSetupCheck/1.0", Accept: "text/html,*/*" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const text = (await res.text()).slice(0, MAX_HTML_BYTES);
    return {
      status: res.status,
      text,
      contentType: res.headers.get("content-type"),
      poweredBy: (res.headers.get("x-powered-by") || "").toLowerCase(),
      server: (res.headers.get("server") || "").toLowerCase(),
      cookies: (res.headers.get("set-cookie") || "").toLowerCase(),
    };
  } catch {
    return null;
  }
}

function hasPulseScript(html: string): boolean {
  return html.includes("/sdk/v1/pulse.js") || html.includes("/sdk/pulse.js");
}

/** The app's browser-safe key (created on first use) plus the origins the snippet needs. */
export async function getSetupInfo(applicationId: string): Promise<Result<SetupInfo>> {
  if (!isSupabaseConfigured()) return { success: false, error: "Supabase not configured." };
  const owned = await getOwnedApp(applicationId);
  if (!owned) return { success: false, error: "Application not found." };

  const { data: existing, error } = await owned.supabase
    .from("ingest_keys")
    .select("public_key")
    .eq("application_id", applicationId)
    .eq("user_id", owned.user.id)
    .eq("kind", "ingest")
    .is("revoked_at", null)
    .not("public_key", "is", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) return { success: false, error: "Could not load your key. Has migration 22 been run?" };

  let key = existing?.public_key as string | undefined;
  if (!key) {
    const created = await createIngestKey({ applicationId });
    if (!created.success || !created.data) return { success: false, error: created.error || "Could not create a key." };
    key = created.data.rawKey;
  }

  return { success: true, data: { key, pulseOrigin: await getPulseOrigin(), appOrigin: owned.appOrigin } };
}

/** Guess the framework from the live site, and whether the Pulse script is already on it. */
export async function detectFramework(applicationId: string): Promise<Result<DetectResult>> {
  const owned = await getOwnedApp(applicationId);
  if (!owned) return { success: false, error: "Application not found." };

  const page = await fetchText(owned.appOrigin + "/");
  if (!page) return { success: true, data: { framework: null, installed: false } };

  const html = page.text;
  let framework: Framework | null = "html";
  if (page.poweredBy.includes("next.js") || html.includes("/_next/static/")) {
    framework = html.includes("__NEXT_DATA__") ? "nextjs-pages" : "nextjs-app";
  } else if (page.poweredBy.includes("express")) {
    framework = "express";
  } else if (
    /gunicorn|uvicorn|hypercorn|waitress|werkzeug|daphne|wsgiserver|python/.test(page.server) ||
    /csrftoken=|csrfmiddlewaretoken/.test(page.cookies + html)
  ) {
    framework = "python";
  } else if (page.poweredBy.includes("php") || /phpsessid=|laravel_session=/i.test(page.cookies) || html.includes("/wp-content/")) {
    framework = "php";
  } else if (/id=["']root["']/.test(html) && (/\/assets\/index-[\w-]+\.js/.test(html) || /\/static\/js\/main\.[\w]+\.js/.test(html))) {
    framework = "react";
  }
  return { success: true, data: { framework, installed: hasPulseScript(html) } };
}

/** Checks the setup, and turns the backend check on once its page works, so nobody has to find that switch. */
export async function finishSetup(applicationId: string, framework: Framework): Promise<Result<{ checks: VerifyCheck[]; backendTurnedOn: boolean }>> {
  const res = await verifySetup(applicationId, framework);
  if (!res.success) return res;
  let backendTurnedOn = false;
  if (res.data.find((c) => c.id === "health")?.ok) {
    const owned = await getOwnedApp(applicationId);
    // Never replaces an address the owner entered, or a check they turned off
    const { data } = owned
      ? await owned.supabase
          .from("applications")
          .update({ health_check_path: "/api/health", health_check_enabled: true })
          .eq("id", applicationId)
          .eq("user_id", owned.user.id)
          .is("health_check_path", null)
          .select("id")
      : { data: null };
    backendTurnedOn = Boolean(data?.length);
  }
  return { success: true, data: { checks: res.data, backendTurnedOn } };
}

/**
 * Checks the live setup:
 *  1. the script tag is on the home page
 *  2. a browser event has arrived (Pulse shows the site with ?pulse_verify=1)
 *  3. /api/health answers, and not just with the site's normal web page
 *  4. a server event arrives (the health route reports one on ?pulse_verify=1)
 */
export async function verifySetup(applicationId: string, framework: Framework): Promise<Result<VerifyCheck[]>> {
  if (!isSupabaseConfigured()) return { success: false, error: "Supabase not configured." };
  const owned = await getOwnedApp(applicationId);
  if (!owned) return { success: false, error: "Application not found." };
  const { supabase, appOrigin } = owned;

  const countEvents = async (families: string[]) => {
    const { count } = await supabase
      .from("error_events")
      .select("id", { count: "exact", head: true })
      .eq("application_id", applicationId)
      .in("user_agent_family", families);
    return count ?? 0;
  };

  const checks: VerifyCheck[] = [];
  const browserOnly = isBrowserOnly(framework);
  const NOT_NEEDED = "Not needed for this kind of site.";

  // 1 + 2. Script tag and browser events. Some setups (e.g. next/script in pages/_app)
  // add the tag after load, so it is not in the HTML: arriving browser events prove it too.
  const home = await fetchText(appOrigin + "/");
  const inHtml = !!home && hasPulseScript(home.text);
  const browserCount = await countEvents(BROWSER_FAMILIES);
  const scriptOk = inHtml || browserCount > 0;
  checks.push({
    id: "script",
    label: "Pulse script on your site",
    ok: scriptOk,
    detail: inHtml
      ? "Found on " + appOrigin
      : browserCount > 0
        ? "Loaded (added after page load, so not in the HTML)."
        : home
          ? "Not found yet. Do step 2 above, put your app live, then press \"Test my site\"."
          : "Could not load " + appOrigin + ".",
  });

  checks.push({
    id: "browser",
    label: "Browser errors reaching Pulse",
    ok: browserCount > 0,
    detail: browserCount > 0
      ? "Received from your site."
      : "Nothing yet. Press \"Test my site\" to send a test.",
  });

  // 3. Health route (also asks it to send a server test event)
  const nodeBefore = await countEvents(SERVER_FAMILIES);
  const health = await fetchText(appOrigin + "/api/health?pulse_verify=1");
  const healthIsPage = !!health && isWebPage(health.contentType, health.text);
  const healthOk = !!health && health.status >= 200 && health.status < 300 && !healthIsPage;
  checks.push({
    id: "health",
    label: "Health check (/api/health)",
    ok: healthOk || (browserOnly ? null : false),
    detail: healthOk
      ? "Your health check answers."
      : browserOnly
        ? NOT_NEEDED
      : healthIsPage && health!.status < 300
        ? "Not there yet. This address shows your normal web page instead. Do step 2 above and put your app live."
      : health
        ? "Answered " + health.status + ". Do step 2 above and put your app live."
        : "No answer from " + appOrigin + "/api/health.",
  });

  // 4. Server events: any ever, or the test the health route just sent
  let nodeCount = nodeBefore;
  if (nodeCount === 0 && healthOk) {
    for (let i = 0; i < 3 && nodeCount === 0; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      nodeCount = await countEvents(SERVER_FAMILIES);
    }
  }
  checks.push({
    id: "server",
    label: "Server errors reaching Pulse",
    ok: nodeCount > 0 || (browserOnly ? null : false),
    detail: nodeCount > 0
      ? "Received from your server."
      : browserOnly
        ? NOT_NEEDED
      : healthOk
        ? "No test arrived. Check the server reporting file and the health route steps."
        : "Needs the health check first.",
  });

  return { success: true, data: checks };
}
