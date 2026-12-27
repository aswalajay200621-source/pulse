"use client";

import { describeStatusCode, explainError, severityLabel } from "@/lib/plain-words";
import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { FixButton } from "@/components/shared/fix-button";
import { Input } from "@/components/ui/input";
import { timeAgo } from "@/components/bounties/shared";
import { Code, CopyLine, DOT, Fold, List, Note, Panel, Point, Row, Section, severityTone } from "@/components/shared/panel";
import { cn } from "@/lib/utils";
import { errorStory, fromVisitor } from "@/lib/errors/story";
import {
  getErrorGroups,
  getErrorEvents,
  updateErrorGroupStatus,
  listIngestKeys,
  createIngestKey,
  revokeIngestKey,
  listSourceMapReleases,
  deleteSourceMapRelease,
  type ErrorGroupRecord,
  type ErrorEventRecord,
  type IngestKeyRecord,
  type SourceMapRelease,
} from "@/app/actions/errors";
import { SetupAssistant } from "@/components/code-health/setup-assistant";

interface Props {
  applicationId: string;
  applicationName: string;
  applicationUrl: string;
  /** Something has arrived from the app, so Pulse really is watching it */
  connected: boolean;
}

/** A git commit is shown short; other version names stay as they are. */
const version = (release: string) => (/^[0-9a-f]{40}$/i.test(release) ? release.slice(0, 7) : release);
const times = (n: number) => (n === 1 ? "once" : `${n} times`);

export function ErrorReportingTab({ applicationId, applicationName, applicationUrl, connected }: Props) {
  const [groups, setGroups] = React.useState<ErrorGroupRecord[]>([]);
  const [keys, setKeys] = React.useState<IngestKeyRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [events, setEvents] = React.useState<Record<string, ErrorEventRecord[]>>({});
  const [newKeyData, setNewKeyData] = React.useState<{ rawKey: string; keyPrefix: string } | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [activeSection, setActiveSection] = React.useState<"errors" | "setup">("errors");
  const [testKey, setTestKey] = React.useState("");
  const [testStatus, setTestStatus] = React.useState<"idle" | "sending" | "received" | "error">("idle");
  const [testMessage, setTestMessage] = React.useState<string | null>(null);
  const [uploadKeys, setUploadKeys] = React.useState<IngestKeyRecord[]>([]);
  const [newUploadKey, setNewUploadKey] = React.useState<string | null>(null);
  const [creatingUploadKey, setCreatingUploadKey] = React.useState(false);
  const [mapReleases, setMapReleases] = React.useState<SourceMapRelease[]>([]);
  const [showMinified, setShowMinified] = React.useState<Record<string, boolean>>({});

  const loadData = React.useCallback(async () => {
    setLoading(true);
    const [groupsRes, keysRes, uploadKeysRes, mapsRes] = await Promise.all([
      getErrorGroups(applicationId),
      listIngestKeys(applicationId, "ingest"),
      listIngestKeys(applicationId, "upload"),
      listSourceMapReleases(applicationId),
    ]);
    if (groupsRes.success) setGroups(groupsRes.data || []);
    if (keysRes.success) setKeys(keysRes.data || []);
    if (uploadKeysRes.success) setUploadKeys(uploadKeysRes.data || []);
    if (mapsRes.success) setMapReleases(mapsRes.data || []);
    setLoading(false);
  }, [applicationId]);

  React.useEffect(() => { loadData(); }, [loadData]);

  const loadEvents = async (groupId: string) => {
    if (events[groupId]) return;
    const res = await getErrorEvents(groupId);
    setEvents((prev) => ({ ...prev, [groupId]: (res.success && res.data) || [] }));
  };

  const handleUpdateStatus = async (groupId: string, status: "open" | "resolved" | "ignored") => {
    await updateErrorGroupStatus(groupId, status);
    setGroups((prev) => prev.map((g) => g.id === groupId ? { ...g, status } : g));
  };

  const handleCreateKey = async () => {
    setCreating(true);
    const res = await createIngestKey({ applicationId, kind: "ingest" });
    if (res.success && res.data) {
      setNewKeyData({ rawKey: res.data.rawKey, keyPrefix: res.data.record.key_prefix });
      setTestKey(res.data.rawKey);
      setKeys((prev) => [res.data!.record, ...prev]);
    }
    setCreating(false);
  };

  const handleSendTestError = async () => {
    const keyToUse = (testKey || newKeyData?.rawKey || "").trim();
    if (!keyToUse) {
      setTestStatus("error");
      setTestMessage("Paste your full key first. It was shown once, when you made it.");
      return;
    }
    setTestStatus("sending");
    setTestMessage(null);
    try {
      const res = await fetch("/api/ingest/error", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-pulse-key": keyToUse,
        },
        body: JSON.stringify({
          name: "PulseTestError",
          message: "[TEST] Pulse test error — you can ignore this",
          stack: "Error: [TEST] Pulse test error\n    at sendTestError (pulse-dashboard:1:1)",
          route: "/pulse-test",
          isTest: true,
        }),
      });
      if (res.status === 202) {
        setTestStatus("received");
        setTestMessage("Received! Test error arrived (no alert email sent).");
        await loadData();
      } else if (res.status === 401) {
        setTestStatus("error");
        setTestMessage("This key is wrong or has been turned off.");
      } else if (res.status === 403) {
        setTestStatus("error");
        setTestMessage("This key isn't allowed to be used from this website.");
      } else if (res.status === 429) {
        setTestStatus("error");
        setTestMessage("Too many tests at once. Wait a minute and try again.");
      } else {
        setTestStatus("error");
        setTestMessage(`It didn't work: ${describeStatusCode(res.status)}.`);
      }
    } catch {
      setTestStatus("error");
      setTestMessage("We couldn't send the test. Check your internet connection.");
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (!confirm("Turn off this key? Apps using it will stop sending error reports.")) return;
    await revokeIngestKey(keyId);
    setKeys((prev) => prev.filter((k) => k.id !== keyId));
  };

  const handleCreateUploadKey = async () => {
    setCreatingUploadKey(true);
    const res = await createIngestKey({ applicationId, kind: "upload" });
    if (res.success && res.data) {
      setNewUploadKey(res.data.rawKey);
      setUploadKeys((prev) => [res.data!.record, ...prev]);
    }
    setCreatingUploadKey(false);
  };

  const handleRevokeUploadKey = async (keyId: string) => {
    if (!confirm("Turn off this upload key? Your app will stop sending its code maps.")) return;
    await revokeIngestKey(keyId);
    setUploadKeys((prev) => prev.filter((k) => k.id !== keyId));
  };

  const handleDeleteRelease = async (release: string) => {
    if (!confirm(`Delete the code maps for version ${release}? New errors from it will be harder to read.`)) return;
    const res = await deleteSourceMapRelease(applicationId, release);
    if (res.success) setMapReleases((prev) => prev.filter((r) => r.release !== release));
  };

  const pulseOrigin =
    process.env.NEXT_PUBLIC_APP_URL ||
    (typeof window !== "undefined" ? window.location.origin : "https://pulse-woad-nine.vercel.app");

  const browserSnippet = (key: string) => `<!-- In your <head>. Catches errors automatically, with breadcrumbs. -->
<script src="${pulseOrigin}/sdk/v1/pulse.js"
        data-key="${key}"
        data-release="YOUR_RELEASE"
        data-environment="production"></script>

<!-- Report handled errors yourself: -->
<script>
  try { riskyThing(); } catch (err) { Pulse.captureException(err); }
  Pulse.addBreadcrumb("checkout", "Applied coupon");
</script>`;

  const nextSnippet = (key: string) => `// app/layout.tsx — Next.js App Router
import Script from "next/script";

<Script
  src="${pulseOrigin}/sdk/v1/pulse.js"
  data-key="${key}"
  data-release={process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA}
  data-environment={process.env.NEXT_PUBLIC_VERCEL_ENV}
  strategy="beforeInteractive"
/>`;

  const nodeSnippet = () => `// 1. Download the server SDK into your project:
//    curl -o src/lib/pulse-node.mjs ${pulseOrigin}/sdk/pulse-node.mjs
// 2. src/instrumentation.ts (Next.js 15):
import * as Pulse from "./lib/pulse-node.mjs";

export function register() {
  Pulse.init({
    key: process.env.PULSE_INGEST_KEY!,   // your pk_ key
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    captureUnhandled: false,              // Next.js handles process errors
  });
}
export const onRequestError = Pulse.onRequestError;

// Anywhere else: await Pulse.captureException(err, { route: "/api/checkout" });`;

  const uploadSnippet = `# 1. Turn on browser source maps (next.config.ts):
#      productionBrowserSourceMaps: true
# 2. Download the uploader:
#      curl -o scripts/pulse-sourcemaps.mjs ${pulseOrigin}/sdk/pulse-sourcemaps.mjs
# 3. Set PULSE_UPLOAD_KEY (your pu_ key) as a secret env var in Vercel / CI.
# 4. Build command:
next build && node scripts/pulse-sourcemaps.mjs \\
  --dir .next/static --url-prefix /_next/static --delete-after
# Release defaults to VERCEL_GIT_COMMIT_SHA. It must match data-release in the SDK.
# --delete-after removes the .map files so your source isn't served publicly.`;

  const displayKey = keys[0];

  const openGroups = groups.filter((g) => g.status === "open");
  const doneGroups = groups.filter((g) => g.status !== "open");
  const shownKey = newKeyData?.rawKey || (displayKey ? displayKey.key_prefix + "••••" : "");
  const turnOff = "text-rose-600 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-400";

  const errorRow = (g: ErrorGroupRecord) => {
    const list = events[g.id];
    const last = list?.[0];
    const crumbs = last?.breadcrumbs || [];
    const story = last && fromVisitor(last.user_agent_family) ? errorStory(crumbs, last.route) : [];
    const raw = last ? showMinified[last.id] && last.raw_stack_excerpt : null;
    return (
      <Fold
        key={g.id}
        tone={g.status === "open" ? severityTone(g.severity) : "off"}
        title={g.title}
        note={`Last seen ${timeAgo(g.last_seen)}${g.count_24h ? `, ${times(g.count_24h)} in 24 hours` : ""}`}
        value={g.status === "open" ? severityLabel(g.severity) : g.status === "resolved" ? "Fixed" : "Ignored"}
        onOpen={() => loadEvents(g.id)}
      >
        <Point title="What it means">{explainError(g.title) ?? "Something in your app's code went wrong. Show the details below to your developer."}</Point>
        {!list ? (
          <Note>Loading...</Note>
        ) : !last ? (
          <Note>It hasn&apos;t happened recently.</Note>
        ) : (
          <Point title="Where it last happened">
            {[last.route && `Page ${last.route}`, last.user_agent_family, last.environment, last.release && `version ${version(last.release)}`].filter(Boolean).join(", ") || "Unknown page"}
          </Point>
        )}
        {story.length > 0 && (
          <Point title="What happened just before">
            <ol className="mt-2 space-y-2.5">
              {story.map((s, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span aria-hidden className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", s.bad ? DOT.bad : DOT.off)} />
                  <span className={cn("min-w-0 break-words", s.bad && "text-foreground")}>{s.text}</span>
                </li>
              ))}
              <li className="flex items-start gap-3">
                <span aria-hidden className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", DOT.bad)} />
                <span className="font-medium text-foreground">Then this error happened</span>
              </li>
            </ol>
          </Point>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {g.status === "open" && list && (
            <FixButton
              fix={{
                appName: applicationName,
                appUrl: applicationUrl,
                problem: g.title,
                meaning: explainError(g.title),
                where: last?.route && last.route !== "/" ? last.route : null,
                evidence: [
                  { label: "How often", text: `${times(g.count_total)} in total, ${times(g.count_24h)} in the last 24 hours` },
                  { label: "Browser or server", text: last?.user_agent_family },
                  { label: "Version", text: last?.release },
                  { label: "Code that failed", text: last?.stack_excerpt },
                  { label: "What the visitor did just before", text: story.map((s) => s.text).join("\n") },
                  { label: "The same in detail", text: crumbs.map((c) => `${c.type}: ${c.message}`).join("\n") },
                ],
              }}
            />
          )}
          {g.status !== "resolved" && <Button size="sm" variant="outline" onClick={() => handleUpdateStatus(g.id, "resolved")}>Mark as fixed</Button>}
          {g.status === "open" && <Button size="sm" variant="outline" onClick={() => handleUpdateStatus(g.id, "ignored")}>Ignore</Button>}
          {g.status !== "open" && <Button size="sm" variant="outline" onClick={() => handleUpdateStatus(g.id, "open")}>Reopen</Button>}
          <Link href={`/dashboard/bounties/new?group=${g.id}`} title="Offer a reward for someone to fix this error" className="inline-flex h-8 items-center rounded-md px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Pay someone to fix it
          </Link>
        </div>
        {last && (last.stack_excerpt || crumbs.length > 0) && (
          <Fold title="Details for your developer">
            {last.stack_excerpt && <Code title={raw ? "Raw code" : last.symbolicated ? "Readable code" : "Code"} code={raw || last.stack_excerpt} />}
            {last.raw_stack_excerpt && (
              <Button size="sm" variant="ghost" onClick={() => setShowMinified((m) => ({ ...m, [last.id]: !m[last.id] }))}>{raw ? "Show readable code" : "Show raw code"}</Button>
            )}
            {crumbs.length > 0 && (
              <Point title="Everything recorded before the error">
                <ol className="space-y-1">
                  {crumbs.map((c, i) => (
                    <li key={i} className="break-all">
                      <span className="tabular-nums">{c.t ? new Date(c.t).toLocaleTimeString() : ""}</span> <span className={c.level === "error" ? "text-rose-600 dark:text-rose-400" : "text-foreground"}>{c.type}</span> {c.message}
                    </li>
                  ))}
                </ol>
              </Point>
            )}
            {list.length > 1 && <Point title="Other times">{list.slice(1, 5).map((e) => timeAgo(e.occurred_at)).join(", ")}</Point>}
          </Fold>
        )}
      </Fold>
    );
  };

  return (
    <Panel>
      <div role="group" aria-label="Errors or setup" className="flex gap-6 border-b border-border/60">
        {([["errors", "Errors"], ["setup", "Setup"]] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={activeSection === id}
            onClick={() => setActiveSection(id)}
            className={cn("-mb-px border-b-2 pb-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", activeSection === id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {label}
            {id === "errors" && openGroups.length > 0 && <span className="ml-2 text-rose-600 dark:text-rose-400">{openGroups.length}</span>}
          </button>
        ))}
      </div>

      {activeSection === "errors" ? (
        loading && !groups.length ? (
          <Note>Loading...</Note>
        ) : (
          <>
            {openGroups.length ? (
              <List>{openGroups.map(errorRow)}</List>
            ) : (
              <Section
                title={connected ? "No errors to fix" : "Not connected yet"}
                hint={connected ? "If something breaks for a visitor, it shows up here." : "Pulse can't see your app's errors yet. Add Pulse to your app first."}
              >
                {!connected && <Button size="sm" onClick={() => setActiveSection("setup")}>Set it up</Button>}
              </Section>
            )}
            {doneGroups.length > 0 && (
              <List>
                <Fold title="Fixed and ignored" value={doneGroups.length}><List>{doneGroups.map(errorRow)}</List></Fold>
              </List>
            )}
          </>
        )
      ) : (
        <>
          <SetupAssistant applicationId={applicationId} />

          <List>
            <Fold title="Your keys" note="A key lets your app send errors to Pulse" value={keys.length || "None"}>
              {newKeyData && (
                <div className="space-y-2">
                  <Note tone="warn">Save this key now. You won&apos;t see it again.</Note>
                  <CopyLine text={newKeyData.rawKey}><Button size="sm" variant="ghost" onClick={() => setNewKeyData(null)}>Done</Button></CopyLine>
                </div>
              )}
              {keys.length > 0 && (
                <List>
                  {keys.map((k) => (
                    <Row key={k.id} title={`${k.key_prefix}••••••`} note={`Made ${new Date(k.created_at).toLocaleDateString([], { dateStyle: "medium" })}${k.allowed_origins.length ? `, works on ${k.allowed_origins.length} ${k.allowed_origins.length === 1 ? "website" : "websites"}` : ""}`}>
                      <Button size="sm" variant="ghost" className={turnOff} onClick={() => handleRevokeKey(k.id)}>Turn off</Button>
                    </Row>
                  ))}
                </List>
              )}
              <Button size="sm" variant="outline" onClick={handleCreateKey} disabled={creating}>{creating ? "Making..." : "Make a new key"}</Button>
              <Note>It is safe for visitors to see this key. It can only send reports, never read them. To replace a key, make a new one, put it in your app, then turn off the old one.</Note>
            </Fold>

            <Fold title="Send a test error" note="Check that your key works">
              <div className="flex flex-wrap gap-2">
                <Input type="password" autoComplete="off" aria-label="Your full key" value={testKey} onChange={(e) => setTestKey(e.target.value)} placeholder="Paste your full key (pk_...)" className="min-w-0 flex-1 basis-56" />
                <Button variant="outline" onClick={handleSendTestError} disabled={testStatus === "sending"}>{testStatus === "sending" ? "Sending..." : "Send test"}</Button>
              </div>
              {testMessage && <Note tone={testStatus === "received" ? "ok" : "bad"}>{testMessage}</Note>}
            </Fold>

            <Fold title="More code examples" note="For your developer">
              {displayKey ? (
                <>
                  <Code title="Any website" hint="It also sends the last 30 things a visitor did, like clicks. It never records what people type." code={browserSnippet(shownKey)} />
                  <Code title="Next.js, in the browser" code={nextSnippet(shownKey)} />
                  <Code title="Next.js or Node.js, on the server" code={nodeSnippet()} />
                  <Note>Don&apos;t put passwords or personal details in error messages. Pulse removes most of them, but not everything.</Note>
                </>
              ) : (
                <Note>Make a key first to see the code.</Note>
              )}
            </Fold>

            <Fold title="Code maps" note="For your developer: errors then point to the exact line of code" value={mapReleases.length || "None"}>
              {newUploadKey && (
                <div className="space-y-2">
                  <Note tone="warn">Save this now as a secret setting called PULSE_UPLOAD_KEY. You won&apos;t see it again. Never put it in your website&apos;s code or on GitHub.</Note>
                  <CopyLine text={newUploadKey}><Button size="sm" variant="ghost" onClick={() => setNewUploadKey(null)}>Done</Button></CopyLine>
                </div>
              )}
              {uploadKeys.length > 0 && (
                <List>
                  {uploadKeys.map((k) => (
                    <Row key={k.id} title={`${k.key_prefix}••••••`} note={`Upload key, made ${new Date(k.created_at).toLocaleDateString([], { dateStyle: "medium" })}`}>
                      <Button size="sm" variant="ghost" className={turnOff} onClick={() => handleRevokeUploadKey(k.id)}>Turn off</Button>
                    </Row>
                  ))}
                </List>
              )}
              <Button size="sm" variant="outline" onClick={handleCreateUploadKey} disabled={creatingUploadKey}>{creatingUploadKey ? "Making..." : "Make an upload key"}</Button>
              <Code title="How to upload them" code={uploadSnippet} />
              {mapReleases.length > 0 && (
                <List>
                  {mapReleases.map((r) => (
                    <Row key={r.release} title={`Version ${version(r.release)}`} note={`${r.files} ${r.files === 1 ? "file" : "files"}, ${(r.bytes / 1024).toFixed(0)} KB, added ${timeAgo(r.lastUploaded)}`}>
                      <Button size="sm" variant="ghost" className={turnOff} onClick={() => handleDeleteRelease(r.release)}>Delete</Button>
                    </Row>
                  ))}
                </List>
              )}
            </Fold>
          </List>
        </>
      )}
    </Panel>
  );
}
