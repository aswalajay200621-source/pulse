"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Power, RefreshCw, Trash2 } from "lucide-react";
import { deleteApplication, updateApplication } from "@/app/actions/applications";
import { getAppMap, type AppMapData } from "@/app/actions/app-map";
import { probeApplicationNow } from "@/app/actions/monitoring";
import { AppMap, AppMapSkeleton, MapFilterToggle, type MapFilter, type PanelId } from "@/components/app-map/app-map";
import { BranchPanel } from "@/components/app-map/branch-panel";
import { PhoneActions } from "@/components/app-map/phone-actions";
import { tellStory } from "@/components/app-map/story-panel";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SiteViewer } from "@/components/shared/site-viewer";

export default function ApplicationDetailsPage() {
  const appId = (useParams()?.id as string) || "";
  const router = useRouter();
  // The open branch lives in the address (?tab=errors), so links and the Back button work
  const tab = useSearchParams().get("tab");

  const [data, setData] = React.useState<AppMapData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"probe" | "toggle" | "delete" | null>(null);
  const [filter, setFilter] = React.useState<MapFilter>("all");
  const [viewing, setViewing] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await getAppMap(appId);
      if (res.data) {
        setData(res.data);
        setError(null);
      } else setError(res.error || "We couldn't load this app.");
    } catch {
      setError("We couldn't load this app. Check your connection and try again.");
    }
  }, [appId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const show = (id: PanelId | null) => window.history.pushState(null, "", `/dashboard/applications/${appId}${id ? `?tab=${id}` : ""}`);
  const panel = data && (tab === "score" || tab === "start" || tab === "story" || data.branches.some((b) => b.id === tab)) ? (tab as PanelId) : null;
  // Errors or the backend aren't connected yet: one copy-paste does both
  const unfinished = data?.branches.some((b) => (b.id === "errors" || b.id === "health-check") && b.state === "off" && b.value !== "Paused") ?? false;
  const enabled = data?.app.monitoring_enabled ?? false;

  const probe = async () => {
    setBusy("probe");
    setMessage(null);
    const res = await probeApplicationNow(appId);
    const r = res.result;
    setMessage(
      !res.success || !r ? res.error || "The check didn't run. Try again."
        : r.ok ? `Your site answered${r.responseTimeMs != null ? ` in ${r.responseTimeMs} ms` : ""}.`
          : `Your site didn't answer properly: ${r.errorMessage || r.status}.`
    );
    await load();
    setBusy(null);
  };

  const toggle = async () => {
    setBusy("toggle");
    setMessage(null);
    const res = await updateApplication(appId, { monitoring_enabled: !enabled });
    if (!res.success) setMessage(res.error || "That didn't save. Try again.");
    await load();
    setBusy(null);
  };

  const remove = async () => {
    if (!data || !confirm(`Permanently delete "${data.app.name}"?`)) return;
    setBusy("delete");
    const res = await deleteApplication(appId);
    if (res.success) router.push("/dashboard/applications");
    else {
      setMessage(res.error || "The app wasn't deleted. Try again.");
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3 sm:flex-initial">
          <Link href="/dashboard/applications" aria-label="Back to My Applications" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          {data && (
            <div className="min-w-0">
              <h1 className="truncate text-lg font-medium leading-tight text-foreground">{data.app.name}</h1>
              <button type="button" title="See your site" onClick={() => setViewing(true)} className="block max-w-full truncate rounded-sm font-mono text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {data.app.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
              </button>
            </div>
          )}
        </div>
        {data && (
          <PhoneActions
            checking={busy === "probe"}
            disabled={busy !== null}
            enabled={enabled}
            unfinished={unfinished}
            filter={filter}
            onCheck={probe}
            onSetup={() => show("start")}
            onToggle={toggle}
            onFilter={setFilter}
            onDelete={remove}
          />
        )}
        {data && (
          <div className="hidden flex-wrap items-center gap-2 sm:flex">
            {unfinished && <Button size="sm" onClick={() => show("start")}>Finish setup</Button>}
            <Button size="sm" variant="outline" onClick={probe} disabled={busy !== null} className="gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${busy === "probe" ? "animate-spin" : ""}`} /> {busy === "probe" ? "Checking..." : "Check now"}
            </Button>
            <Button size="sm" variant="outline" onClick={toggle} disabled={busy !== null} className="gap-1.5">
              <Power className="h-3.5 w-3.5" /> {enabled ? "Pause" : "Resume"}
            </Button>
            <Button size="sm" variant="ghost" onClick={remove} disabled={busy !== null} className="gap-1.5 text-rose-600 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-400">
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
            <MapFilterToggle value={filter} onChange={setFilter} />
          </div>
        )}
      </div>
      <p role="status" className="text-xs text-muted-foreground empty:hidden">{message}</p>

      {data?.story && (
        <button type="button" aria-haspopup="dialog" onClick={() => show("story")} className="flex w-full items-start gap-3 rounded-xl border border-border/70 bg-card px-5 py-4 text-left transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", data.story.endedAt ? "bg-emerald-500" : "bg-rose-500 dark:bg-rose-400")} />
          <span className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">{tellStory(data.story)}</span>
          <span className="shrink-0 text-[13px] font-medium text-muted-foreground">Details</span>
        </button>
      )}

      {data ? (
        <AppMap data={data} filter={filter} onOpen={show} />
      ) : error ? (
        <div className="rounded-lg border border-border/60 bg-card p-6 text-sm">
          <p className="text-foreground">{error}</p>
          <Button size="sm" variant="outline" onClick={load} className="mt-3">Try again</Button>
        </div>
      ) : (
        <AppMapSkeleton />
      )}

      {data && viewing && <SiteViewer title={data.app.name} url={data.app.url} applicationId={appId} onClose={() => setViewing(false)} />}

      {data && panel && (
        <BranchPanel
          key={panel}
          id={panel}
          data={data}
          onChanged={load}
          onClose={() => {
            show(null);
            load(); // something may have been set up in the panel
          }}
        />
      )}
    </div>
  );
}
