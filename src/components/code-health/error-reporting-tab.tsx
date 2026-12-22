"use client";

import { describeStatusCode, severityLabel, explainError } from "@/lib/plain-words";
import * as React from "react";
import Link from "next/link";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { AlertTriangle, Bug, CheckCircle2, ChevronDown, ChevronRight, Copy, Eye, EyeOff, FileCode2, KeyRound, Plus, RefreshCw, Trash2, XCircle } from "lucide-react";

interface Props {
  applicationId: string;
  applicationUrl: string;
}

const SEVERITY_COLORS: Record<string, string> = {
  critical: "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30",
  high: "bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30",
  medium: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-yellow-500/30",
  low: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
};

const STATUS_COLORS: Record<string, string> = {
  open: "bg-red-500/10 text-red-600 dark:text-red-400",
  resolved: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  ignored: "bg-muted text-muted-foreground",
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return "just now";
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

export function ErrorReportingTab({ applicationId, applicationUrl }: Props) {
  const [groups, setGroups] = React.useState<ErrorGroupRecord[]>([]);
  const [keys, setKeys] = React.useState<IngestKeyRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [selectedGroup, setSelectedGroup] = React.useState<ErrorGroupRecord | null>(null);
  const [events, setEvents] = React.useState<ErrorEventRecord[]>([]);
  const [eventsLoading, setEventsLoading] = React.useState(false);
  const [newKeyData, setNewKeyData] = React.useState<{ rawKey: string; keyPrefix: string } | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [showSnippets, setShowSnippets] = React.useState(false);
  const [copiedKey, setCopiedKey] = React.useState(false);
  const [activeSection, setActiveSection] = React.useState<"errors" | "setup">("errors");
  const [testKey, setTestKey] = React.useState("");
  const [testStatus, setTestStatus] = React.useState<"idle" | "sending" | "received" | "error">("idle");
  const [testMessage, setTestMessage] = React.useState<string | null>(null);
  const [uploadKeys, setUploadKeys] = React.useState<IngestKeyRecord[]>([]);
  const [newUploadKey, setNewUploadKey] = React.useState<string | null>(null);
  const [creatingUploadKey, setCreatingUploadKey] = React.useState(false);
  const [mapReleases, setMapReleases] = React.useState<SourceMapRelease[]>([]);
  const [showMinified, setShowMinified] = React.useState<Record<string, boolean>>({});
  const [showCrumbs, setShowCrumbs] = React.useState<Record<string, boolean>>({});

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

  const handleSelectGroup = async (group: ErrorGroupRecord) => {
    setSelectedGroup(group);
    setEventsLoading(true);
    const res = await getErrorEvents(group.id);
    if (res.success) setEvents(res.data || []);
    setEventsLoading(false);
  };

  const handleUpdateStatus = async (groupId: string, status: "open" | "resolved" | "ignored") => {
    await updateErrorGroupStatus(groupId, status);
    setGroups((prev) => prev.map((g) => g.id === groupId ? { ...g, status } : g));
    if (selectedGroup?.id === groupId) setSelectedGroup((g) => g ? { ...g, status } : g);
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

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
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
  const displayRawKey = newKeyData?.rawKey || "";

  return (
    <div className="space-y-4">
      {/* Section toggle */}
      <div className="flex items-center gap-2 border-b border-border/60 pb-2">
        <button
          onClick={() => setActiveSection("errors")}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${activeSection === "errors" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
        >
          Errors
          {groups.filter((g) => g.status === "open").length > 0 && (
            <span className="ml-1.5 rounded-full bg-red-500 text-white text-[10px] px-1.5 py-0.5">
              {groups.filter((g) => g.status === "open").length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveSection("setup")}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${activeSection === "setup" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
        >
          Setup &amp; Keys
        </button>
      </div>

      {activeSection === "errors" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Error groups list */}
          <Card className="border-border/60">
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Bug className="h-4 w-4 text-muted-foreground" />
                  Errors
                </CardTitle>
                <CardDescription className="text-xs">The same error is listed once, with how often it happened</CardDescription>
              </div>
              <Button size="sm" variant="ghost" onClick={loadData} className="h-7 w-7 p-0">
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="text-xs text-muted-foreground text-center py-6">Loading...</div>
              ) : groups.length === 0 ? (
                <div className="text-center py-8">
                  <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500 mb-2" />
                  <p className="text-xs text-muted-foreground">No errors reported yet.</p>
                  <p className="text-xs text-muted-foreground mt-1">Add the Pulse script to your app to see errors here. Open Setup &amp; Keys.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {groups.map((group) => (
                    <button
                      key={group.id}
                      onClick={() => handleSelectGroup(group)}
                      className={`w-full text-left rounded-lg border p-3 transition-colors hover:bg-muted/40 ${selectedGroup?.id === group.id ? "border-primary/50 bg-muted/40" : "border-border/60"}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-foreground line-clamp-2 flex-1">{group.title}</span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold border ${SEVERITY_COLORS[group.severity] || ""}`}>
                          {severityLabel(group.severity)}
</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1.5 text-[11px] text-muted-foreground">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${STATUS_COLORS[group.status] || ""}`}>
                          {group.status === "resolved" ? "fixed" : group.status}
</span>
                        <span>{group.count_24h} times in 24 hours</span>
                        <span>·</span>
                        <span>{timeAgo(group.last_seen)}</span>
                        {group.last_route && <span className="font-mono truncate max-w-[100px]">{group.last_route}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Event detail */}
          <Card className="border-border/60">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                {selectedGroup ? selectedGroup.title.slice(0, 60) : "Choose an error"}
              </CardTitle>
              {selectedGroup && (
                <CardDescription className="text-xs">{explainError(selectedGroup.title) ?? "Show the details below to your developer."}</CardDescription>
              )}
            </CardHeader>
            <CardContent>
              {!selectedGroup ? (
                <p className="text-xs text-muted-foreground text-center py-8">Click an error to see what happened.</p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => handleUpdateStatus(selectedGroup.id, "resolved")}
                      disabled={selectedGroup.status === "resolved"}
                    >
                      <CheckCircle2 className="h-3 w-3 mr-1" />Mark as fixed
</Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => handleUpdateStatus(selectedGroup.id, "ignored")}
                      disabled={selectedGroup.status === "ignored"}
                    >
                      <EyeOff className="h-3 w-3 mr-1" />Ignore
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => handleUpdateStatus(selectedGroup.id, "open")}
                      disabled={selectedGroup.status === "open"}
                    >
                      <Eye className="h-3 w-3 mr-1" />Reopen
                    </Button>
                    <Link
                      href={`/dashboard/bounties/new?group=${selectedGroup.id}`}
                      className="ml-auto inline-flex h-7 items-center rounded-md border border-primary/40 px-2.5 text-xs font-medium text-primary hover:bg-primary/10"
                      title="Offer a reward for someone to fix this error"
                    >
                      Post bounty
                    </Link>
                  </div>

                  {eventsLoading ? (
                    <div className="text-xs text-muted-foreground text-center py-4">Loading...</div>
                  ) : events.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-4">It hasn&apos;t happened recently.</p>
                  ) : (
                    <div className="space-y-2">
                      {events.slice(0, 5).map((ev) => {
                        const minified = showMinified[ev.id] && ev.raw_stack_excerpt;
                        const crumbs = ev.breadcrumbs || [];
                        return (
                          <div key={ev.id} className="rounded-lg border border-border/60 bg-muted/20 p-2.5 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                              <span>{timeAgo(ev.occurred_at)}</span>
                              {ev.route && <span className="font-mono truncate max-w-[120px]">{ev.route}</span>}
                              {ev.user_agent_family && <span>{ev.user_agent_family}</span>}
                              {ev.environment && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{ev.environment}</span>
                              )}
                              {ev.release && (
                                <span className="font-mono" title={ev.release}>
                                  {/^[0-9a-f]{40}$/i.test(ev.release) ? ev.release.slice(0, 7) : ev.release}
                                </span>
                              )}
                              {ev.symbolicated && (
                                <span className="rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.5 text-[10px] font-medium">
                                  Readable code
                                </span>
                              )}
                            </div>
                            {ev.stack_excerpt && (
                              <details>
                                <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">Details for your developer</summary>
                                <pre className="mt-1.5 text-[10px] font-mono bg-muted/50 rounded p-2 overflow-x-auto whitespace-pre-wrap break-all max-h-48">
                                  {minified ? ev.raw_stack_excerpt : ev.stack_excerpt}
                                </pre>
                              </details>
                            )}
                            <div className="flex items-center gap-3">
                              {ev.raw_stack_excerpt && (
                                <button
                                  className="text-[10px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                                  onClick={() => setShowMinified((m) => ({ ...m, [ev.id]: !m[ev.id] }))}
                                >
                                  {minified ? "Show readable code" : "Show raw code"}
                                </button>
                              )}
                              {crumbs.length > 0 && (
                                <button
                                  className="text-[10px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                                  onClick={() => setShowCrumbs((m) => ({ ...m, [ev.id]: !m[ev.id] }))}
                                >
                                  {showCrumbs[ev.id] ? "Hide" : "Show"} what they did before the error ({crumbs.length})
                                </button>
                              )}
                            </div>
                            {showCrumbs[ev.id] && crumbs.length > 0 && (
                              <ol className="space-y-0.5 border-l border-border/60 pl-2">
                                {crumbs.map((c, i) => (
                                  <li key={i} className="text-[10px] font-mono flex gap-2">
                                    <span className="text-muted-foreground shrink-0 w-14">
                                      {c.t ? new Date(c.t).toISOString().slice(11, 19) : ""}
                                    </span>
                                    <span className={`shrink-0 w-16 ${c.level === "error" ? "text-red-500" : c.level === "warning" ? "text-yellow-600 dark:text-yellow-400" : "text-muted-foreground"}`}>
                                      {c.type}
                                    </span>
                                    <span className="break-all">{c.message}</span>
                                  </li>
                                ))}
                              </ol>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          <SetupAssistant applicationId={applicationId} />

          {/* New key revealed */}
          {newKeyData && (
            <Card className="border-emerald-500/30 bg-emerald-500/5">
              <CardContent className="p-4 space-y-2">
                <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  Your key. Save it now, it won&apos;t be shown again
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 rounded bg-muted px-3 py-2 text-xs font-mono break-all">{newKeyData.rawKey}</code>
                  <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => handleCopy(newKeyData.rawKey)}>
                    <Copy className="h-3.5 w-3.5 mr-1" />
                    {copiedKey ? "Copied!" : "Copy"}
                  </Button>
                </div>
                <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={() => setNewKeyData(null)}>
                  I have saved it — dismiss
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Key management */}
          <Card className="border-border/60">
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-muted-foreground" />
                  Your keys
                </CardTitle>
                <CardDescription className="text-xs">
                  Keys are safe to use in browser code — they can only send reports, not read data.
                </CardDescription>
              </div>
              <Button size="sm" variant="outline" className="gap-1.5 h-8" onClick={handleCreateKey} disabled={creating}>
                <Plus className="h-3.5 w-3.5" />
                {creating ? "Creating..." : "New Key"}
              </Button>
            </CardHeader>
            <CardContent>
              {keys.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">No keys yet. Create one to start collecting errors.</p>
              ) : (
                <div className="space-y-2">
                  {keys.map((key) => (
                    <div key={key.id} className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 p-3">
                      <div className="space-y-0.5">
                        <code className="text-xs font-mono text-foreground">{key.key_prefix}••••••••••</code>
                        <p className="text-[11px] text-muted-foreground">
                          Created {new Date(key.created_at).toLocaleDateString()}
                          {key.allowed_origins.length > 0 && ` · ${key.allowed_origins.length} origin(s)`}
                        </p>
                      </div>
                      <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:text-destructive" onClick={() => handleRevokeKey(key.id)}>
                        <XCircle className="h-3.5 w-3.5 mr-1" />Turn off
</Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Source maps */}
          <Card className="border-border/60">
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-muted-foreground" />
                  Code maps
</CardTitle>
                <CardDescription className="text-xs">
                  For developers: upload source maps when you build your app, so errors point to the exact line in your code.
                </CardDescription>
              </div>
              <Button size="sm" variant="outline" className="gap-1.5 h-8 shrink-0" onClick={handleCreateUploadKey} disabled={creatingUploadKey}>
                <Plus className="h-3.5 w-3.5" />
                {creatingUploadKey ? "Creating..." : "New Upload Key"}
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {newUploadKey && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
                  <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Upload key. Save it now as a secret setting called PULSE_UPLOAD_KEY. It won&apos;t be shown again.
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 rounded bg-muted px-3 py-2 text-xs font-mono break-all">{newUploadKey}</code>
                    <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => handleCopy(newUploadKey)}>
                      <Copy className="h-3.5 w-3.5 mr-1" />
                      {copiedKey ? "Copied!" : "Copy"}
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Keep this key secret. Never put it in your website&apos;s code or on GitHub.
                  </p>
                  <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={() => setNewUploadKey(null)}>
                    I have saved it — dismiss
                  </Button>
                </div>
              )}

              {uploadKeys.length > 0 && (
                <div className="space-y-2">
                  {uploadKeys.map((key) => (
                    <div key={key.id} className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 p-3">
                      <div className="space-y-0.5">
                        <code className="text-xs font-mono text-foreground">{key.key_prefix}••••••••••</code>
                        <p className="text-[11px] text-muted-foreground">Upload key · created {new Date(key.created_at).toLocaleDateString()}</p>
                      </div>
                      <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:text-destructive" onClick={() => handleRevokeUploadKey(key.id)}>
                        <XCircle className="h-3.5 w-3.5 mr-1" />Turn off
</Button>
                    </div>
                  ))}
                </div>
              )}

              <pre className="text-[10px] font-mono bg-muted/50 rounded p-3 overflow-x-auto whitespace-pre-wrap">{uploadSnippet}</pre>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-foreground">Uploaded releases</p>
                {mapReleases.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No code maps yet.</p>
                ) : (
                  mapReleases.map((r) => (
                    <div key={r.release} className="flex items-center justify-between rounded-lg border border-border/60 bg-muted/20 p-2.5">
                      <div className="space-y-0.5">
                        <code className="text-xs font-mono text-foreground" title={r.release}>
                          {/^[0-9a-f]{40}$/i.test(r.release) ? r.release.slice(0, 7) : r.release}
                        </code>
                        <p className="text-[11px] text-muted-foreground">
                          {r.files} file{r.files === 1 ? "" : "s"} · {(r.bytes / 1024).toFixed(0)} KB · {timeAgo(r.lastUploaded)}
                        </p>
                      </div>
                      <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:text-destructive" onClick={() => handleDeleteRelease(r.release)}>
                        <Trash2 className="h-3.5 w-3.5 mr-1" />Delete
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>

          {/* Send Test Error */}
          <Card className="border-border/60">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Send Test Error</CardTitle>
              <CardDescription className="text-xs">
                Check that your key works. A test never sends you an alert.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  value={testKey}
                  onChange={(e) => setTestKey(e.target.value)}
                  placeholder="Paste your full key (pk_...)"
                  className="flex-1 rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleSendTestError}
                  disabled={testStatus === "sending"}
                  className="h-8 text-xs shrink-0"
                >
                  {testStatus === "sending" ? "Sending..." : "Send test error"}
                </Button>
              </div>
              {testMessage && (
                <p
                  className={`text-xs ${
                    testStatus === "received"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-red-500"
                  }`}
                >
                  {testMessage}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Snippets */}
          <Card className="border-border/60">
            <CardHeader className="pb-3">
              <button
                className="flex items-center justify-between w-full text-left"
                onClick={() => setShowSnippets((s) => !s)}
              >
                <CardTitle className="text-sm font-semibold">Add Pulse to your app</CardTitle>
                {showSnippets ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
              </button>
            </CardHeader>
            {showSnippets && (
              <CardContent className="space-y-4">
                {displayKey ? (
                  <>
                    <div className="rounded-lg border border-border/60 bg-muted/10 p-3 space-y-2">
                      <p className="text-xs font-semibold text-foreground">🌐 Browser (any site)</p>
                      <p className="text-[11px] text-muted-foreground">
                        One line to paste. It reports errors your visitors run into, with the last 30 things they did before it (like clicks and page changes). It never records what people type.
                      </p>
                      <pre className="text-[10px] font-mono bg-muted/50 rounded p-3 overflow-x-auto whitespace-pre-wrap">
                        {browserSnippet(newKeyData?.rawKey || displayKey.key_prefix + "••••")}
                      </pre>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-muted/10 p-3 space-y-2">
                      <p className="text-xs font-semibold text-foreground">▲ Next.js (browser)</p>
                      <pre className="text-[10px] font-mono bg-muted/50 rounded p-3 overflow-x-auto whitespace-pre-wrap">
                        {nextSnippet(newKeyData?.rawKey || displayKey.key_prefix + "••••")}
                      </pre>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-muted/10 p-3 space-y-2">
                      <p className="text-xs font-semibold text-foreground">🖥 Node.js / Next.js server</p>
                      <pre className="text-[10px] font-mono bg-muted/50 rounded p-3 overflow-x-auto whitespace-pre-wrap">
                        {nodeSnippet()}
                      </pre>
                    </div>
                    <div className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-3 space-y-1">
                      <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">🔒 Security notes</p>
                      <ul className="text-[11px] text-muted-foreground space-y-0.5 list-disc list-inside">
                        <li>It is safe for visitors to see this key. It can only <em>send</em> reports, never read them.</li>
                        <li>You can limit a key to your own website, so nobody else can use it.</li>
                        <li>Don&apos;t put passwords or personal details in error messages. Pulse removes most of them, but not everything.</li>
                        <li>To replace a key: make a new one, put it in your app, then turn off the old one.</li>
                      </ul>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">Create a key above to see what to paste.</p>
                )}
              </CardContent>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
