"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, RefreshCw } from "lucide-react";
import { getUnifiedDashboardData, type UnifiedAppRow, type UnifiedDashboardData } from "@/app/actions/dashboard";
import { timeAgo } from "@/components/bounties/shared";
import { FirstRunChecklist } from "@/components/dashboard/first-run-checklist";
import { DOT, TONE_TEXT, severityTone, type Tone } from "@/components/shared/panel";
import { formatMs } from "@/components/shared/response-chart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { plainMessage, severityCounts } from "@/lib/plain-words";
import { cn } from "@/lib/utils";

const CARD = "rounded-xl border border-border/70 bg-card";
const LINK = "transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
/** The header and every app share these columns, so they always line up. */
const COLUMNS = "xl:grid xl:grid-cols-[minmax(0,1fr)_7rem_7rem_6rem_7rem_6rem_5rem_1rem] xl:items-center xl:gap-x-4";
const SEARCH_FROM = 6; // a handful of apps doesn't need a search box

const STATUS: Record<UnifiedAppRow["status"], { label: string; tone: Tone; order: number }> = {
  down: { label: "Down", tone: "bad", order: 0 },
  backend: { label: "Backend down", tone: "bad", order: 1 },
  degraded: { label: "Slow", tone: "warn", order: 2 },
  pending: { label: "Not checked", tone: "off", order: 3 },
  maintenance: { label: "Maintenance", tone: "off", order: 4 },
  online: { label: "Online", tone: "ok", order: 5 },
};
const BAND: Record<UnifiedAppRow["healthBand"], Tone> = { green: "ok", yellow: "warn", red: "bad" };
const EXPIRY_NAME: Record<string, string> = { ssl_certificate: "Security certificate", domain: "Web address" };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const daysTone = (days: number | null): Tone => (days == null ? "off" : days <= 7 ? "bad" : days <= 30 ? "warn" : "ok");
const daysLeft = (days: number | null) => (days == null ? "Unknown" : days < 0 ? "Expired" : days === 0 ? "Today" : `${plural(days, "day")} left`);

function Summary({ data }: { data: UnifiedDashboardData }) {
  const { totalApps, onlineApps, downApps, brokenBackends, warningApps, unreadAlerts, upcomingExpiriesCount } = data;
  const notOnline = [downApps && `${downApps} down`, brokenBackends && `${brokenBackends} with a broken backend`, warningApps && `${warningApps} slow`].filter(Boolean).join(", ");
  const items: { label: string; value: React.ReactNode; note: string; tone?: Tone; href: string }[] = [
    {
      label: "Apps working",
      value: <>{onlineApps}<span className="ml-1.5 text-lg font-medium text-muted-foreground">of {totalApps}</span></>,
      note: notOnline || (onlineApps === totalApps ? "Everything answers" : "Waiting for the first check"),
      tone: downApps || brokenBackends ? "bad" : warningApps ? "warn" : undefined,
      href: "/dashboard/applications",
    },
    {
      label: "Security issues",
      value: data.openFindings,
      note: severityCounts(data.findingCounts) || (data.latestScanAt ? `Last scan ${timeAgo(data.latestScanAt)}` : "Not scanned yet"),
      tone: data.findingCounts.critical || data.findingCounts.high ? "bad" : data.openFindings ? "warn" : undefined,
      href: "/dashboard/security",
    },
    { label: "Unread alerts", value: unreadAlerts, note: unreadAlerts ? "Open to read them" : "You're up to date", tone: unreadAlerts ? "warn" : undefined, href: "/dashboard/alerts" },
    { label: "Running out soon", value: upcomingExpiriesCount, note: "Certificates, web addresses, keys", tone: upcomingExpiriesCount ? "warn" : undefined, href: "/dashboard/expiry" },
  ];
  return (
    <section aria-label="Summary" className={cn(CARD, "grid grid-cols-2 gap-px overflow-hidden bg-border/70 lg:grid-cols-4")}>
      {items.map((item) => (
        <Link key={item.label} href={item.href} className="group bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <span className="block h-full p-4 transition-colors group-hover:bg-accent/50 sm:p-6">
            <span className="block text-[13px] text-muted-foreground">{item.label}</span>
            <span className={"mt-2 block text-3xl font-semibold tracking-tight text-foreground"}>{item.value}</span>
            <span className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              {item.tone && <span aria-hidden className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", DOT[item.tone])} />}
              {item.note}
            </span>
          </span>
        </Link>
      ))}
    </section>
  );
}

function Fact({ label, tone, children }: { label: string; tone?: Tone; children: React.ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="block text-xs text-muted-foreground xl:sr-only">{label}</span>
      <span className={cn("text-[13px]", tone ? TONE_TEXT[tone] : "text-foreground")}>{children}</span>
    </span>
  );
}

function AppRow({ app }: { app: UnifiedAppRow }) {
  const status = STATUS[app.status];
  return (
    <Link href={`/dashboard/applications/${app.id}`} className={cn("block px-4 py-4 sm:px-6", COLUMNS, LINK)}>
      <span className="flex min-w-0 items-start gap-3">
        <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[status.tone])} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">{app.name}</span>
          <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{app.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>
        </span>
      </span>
      <span className="mt-4 grid grid-cols-3 gap-x-4 gap-y-3 pl-5 md:grid-cols-6 xl:contents">
        <span className="min-w-0">
          <span className="block text-xs text-muted-foreground xl:sr-only">Status</span>
          <span className={cn("block text-[13px]", TONE_TEXT[status.tone])}>{status.label}</span>
          {app.lastCheckedAt && <span className="block text-xs text-muted-foreground">{timeAgo(app.lastCheckedAt)}</span>}
        </span>
        <Fact label="Time online">{app.uptimePercentage === null ? "No data" : `${app.uptimePercentage}%`}</Fact>
        <Fact label="Speed">{app.latestResponseTime === null ? "No data" : formatMs(app.latestResponseTime)}</Fact>
        <Fact label="Security" tone={app.seriousFindingsCount ? "bad" : app.openFindingsCount ? "warn" : "ok"}>{app.openFindingsCount ? plural(app.openFindingsCount, "issue") : "No issues"}</Fact>
        <Fact label="Errors" tone={app.openErrorsCount ? "warn" : undefined}>{app.openErrorsCount || "None"}</Fact>
        <Fact label="Score" tone={BAND[app.healthBand]}><span className="font-semibold">{app.healthScore}</span><span className="text-muted-foreground">/100</span></Fact>
      </span>
      <ChevronRight aria-hidden className="hidden h-4 w-4 text-muted-foreground xl:block" />
    </Link>
  );
}

function Applications({ apps }: { apps: UnifiedAppRow[] }) {
  const [search, setSearch] = React.useState("");
  const q = search.trim().toLowerCase();
  // Problems first, then by name
  const shown = apps
    .filter((a) => a.name.toLowerCase().includes(q) || a.url.toLowerCase().includes(q))
    .sort((a, b) => STATUS[a.status].order - STATUS[b.status].order || a.name.localeCompare(b.name));
  return (
    <section className={cn(CARD, "overflow-hidden")}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <h2 className="text-[15px] font-semibold text-foreground">Your apps</h2>
        {apps.length >= SEARCH_FROM && <Input aria-label="Search your apps" placeholder="Search your apps" value={search} onChange={(e) => setSearch(e.target.value)} className="h-8 w-52 text-[13px]" />}
      </div>
      <div aria-hidden className={cn("hidden border-t border-border/60 px-6 py-2.5 text-xs text-muted-foreground", COLUMNS)}>
        <span className="pl-5">App</span><span>Status</span><span>Time online, 24h</span><span>Speed</span><span>Security</span><span>Errors</span><span>Score</span>
      </div>
      <div className="divide-y divide-border/60 border-t border-border/60">
        {shown.map((app) => <AppRow key={app.id} app={app} />)}
        {!shown.length && <p className="px-6 py-8 text-center text-[13px] text-muted-foreground">No app matches &quot;{search}&quot;.</p>}
      </div>
    </section>
  );
}

function ListCard({ title, href, linkText, empty, className, children }: { title: string; href: string; linkText: string; empty: string | null; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn(CARD, "flex flex-col overflow-hidden", className)}>
      <div className="flex items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>
        <Link href={href} className="inline-flex shrink-0 items-center gap-1 rounded-sm text-[13px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {linkText} <ArrowRight aria-hidden className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div className="flex flex-1 flex-col divide-y divide-border/60 border-t border-border/60">
        {empty ? <p className="m-auto max-w-xs px-6 py-10 text-center text-[13px] leading-relaxed text-muted-foreground [text-wrap:balance]">{empty}</p> : children}
      </div>
    </section>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-6">
      {["h-32", "h-44", "h-64"].map((h) => <div key={h} className={cn(CARD, h)} />)}
    </div>
  );
}

export default function DashboardPage() {
  const [data, setData] = React.useState<UnifiedDashboardData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await getUnifiedDashboardData();
      if (res.data) setData(res.data);
      setError(res.data ? null : "We couldn't load your apps. Try Refresh.");
    } catch {
      setError("We couldn't load your apps. Check your connection, then try Refresh.");
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Overview</h1>
          <p className="mt-1 text-sm text-muted-foreground">How your apps are doing right now.</p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading} className="shrink-0 gap-1.5">
          <RefreshCw aria-hidden className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
        </Button>
      </div>

      {error && <p role="alert" className={cn("text-sm", TONE_TEXT.bad)}>{error}</p>}
      {!data && loading && <Loading />}

      {data && data.totalApps === 0 && (
        <section className={cn(CARD, "px-6 py-14 text-center")}>
          <h2 className="text-lg font-semibold text-foreground">Add your first app</h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">Give Pulse its web address. It starts checking that your app works and is safe.</p>
          <Link href="/dashboard/applications" className="mt-5 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Add an app</Link>
        </section>
      )}

      {data && data.totalApps > 0 && (
        <>
          <Summary data={data} />
          <FirstRunChecklist />
          <Applications apps={data.apps} />
          <div className="grid gap-6 lg:grid-cols-5">
            <ListCard className="lg:col-span-3" title="Recent alerts" href="/dashboard/alerts" linkText="All alerts" empty={data.recentAlerts.length ? null : "No alerts yet. If something breaks, it shows up here."}>
              {data.recentAlerts.slice(0, 4).map((alert) => (
                <div key={alert.id} className="flex items-start gap-3 px-4 py-4 sm:px-6">
                  <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[alert.is_read ? "off" : severityTone(alert.severity)])} />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium leading-5 text-foreground">{plainMessage(alert.title)}</p>
                    {alert.description && <p className="mt-0.5 line-clamp-2 break-words text-[13px] leading-5 text-muted-foreground">{plainMessage(alert.description)}</p>}
                  </div>
                  <span className="shrink-0 text-xs leading-5 text-muted-foreground">{timeAgo(alert.created_at)}</span>
                </div>
              ))}
            </ListCard>
            <ListCard className="lg:col-span-2" title="Expiry dates" href="/dashboard/expiry" linkText="All dates" empty={data.upcomingExpiries.length ? null : "No dates yet. Pulse warns you here before a security certificate, web address or key runs out."}>
              {data.upcomingExpiries.slice(0, 5).map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-4 px-4 py-4 sm:px-6">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium leading-5 text-foreground">{EXPIRY_NAME[item.category] ?? item.name}</p>
                    <p className="mt-0.5 truncate text-[13px] leading-5 text-muted-foreground">{item.expiry_date ? new Date(item.expiry_date).toLocaleDateString([], { dateStyle: "medium" }) : "Date not found"}</p>
                  </div>
                  <span className={cn("shrink-0 text-[13px]", TONE_TEXT[daysTone(item.days_remaining)])}>{daysLeft(item.days_remaining)}</span>
                </div>
              ))}
            </ListCard>
          </div>
        </>
      )}
    </div>
  );
}
