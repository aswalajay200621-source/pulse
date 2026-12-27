"use client";

import * as React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AlertCircle, CheckCircle2, ChevronDown, Save } from "lucide-react";
import {
  addPushDevice,
  isPushDeviceOn,
  removePushDevice,
  connectChannel,
  disconnectChannel,
  disconnectTelegram,
  isTelegramConnected,
  startTelegram,
  getNotificationSettings,
  saveNotificationSettings,
  sendTestAlert,
  type TestAlertResult,
  type NotificationSettings,
} from "@/app/actions/notifications";
import { DOT } from "@/components/shared/panel";
import { cn } from "@/lib/utils";
import { CHANNEL_NAMES, type ChannelKind, type MinSeverity } from "@/lib/alerts/channels";

const HELP: Record<ChannelKind, { placeholder: string; how: string }> = {
  slack: {
    placeholder: "https://hooks.slack.com/services/...",
    how: "In Slack: create an app at api.slack.com/apps, turn on Incoming Webhooks, choose a channel, then copy the link and paste it here.",
  },
  discord: {
    placeholder: "https://discord.com/api/webhooks/...",
    how: "In Discord: open the channel's settings, then Integrations, Webhooks, New Webhook, Copy Webhook URL. Paste it here.",
  },
  teams: {
    placeholder: "https://...",
    how: "In Teams: open the menu next to the channel's name, choose Workflows, and pick the one that sends webhook alerts to a channel. At the end, copy the link it gives you and paste it here. You need a work or school account.",
  },
  google: {
    placeholder: "https://chat.googleapis.com/v1/spaces/...",
    how: "In Google Chat: open the menu next to the space's name, choose Apps and integrations, then Webhooks, and add one called Pulse. Copy its link and paste it here. You need a work account.",
  },
};

const BOX = "space-y-2 rounded-lg border border-border/60 p-3";

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-center gap-1 text-xs text-red-500">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {children}
    </p>
  );
}

function Connected({ children = "Connected" }: { children?: React.ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
      <CheckCircle2 className="h-3.5 w-3.5" /> {children}
    </span>
  );
}

function ChannelRow({ kind, connected, onChange }: { kind: ChannelKind; connected: boolean; onChange: (c: boolean) => void }) {
  const [url, setUrl] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const help = HELP[kind];

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, next: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (res.success) {
        setUrl("");
        onChange(next);
      } else setError(res.error ?? "Something went wrong.");
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="group px-3">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="text-xs font-semibold text-foreground">{CHANNEL_NAMES[kind]}</span>
        <span className="flex items-center gap-2.5">
          {connected ? <Connected /> : <span className="text-[11px] text-muted-foreground">Not connected</span>}
          <ChevronDown aria-hidden className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="space-y-2.5 pb-4">
        <p className="text-[11px] leading-relaxed text-muted-foreground">{help.how}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            aria-label={`${CHANNEL_NAMES[kind]} link`}
            type="password"
            autoComplete="off"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={connected ? "Paste a new link to replace it" : help.placeholder}
          />
          <Button type="button" size="sm" className="h-9 shrink-0" disabled={busy || !url.trim()} onClick={() => run(() => connectChannel(kind, url), true)}>
            {busy ? "Working…" : connected ? "Replace" : "Test and connect"}
          </Button>
          {connected && (
            <Button type="button" size="sm" variant="outline" className="h-9 shrink-0" disabled={busy} onClick={() => run(() => disconnectChannel(kind), false)}>
              Disconnect
            </Button>
          )}
        </div>
        {error && <Problem>{error}</Problem>}
      </div>
    </details>
  );
}

type PushState = "checking" | "off" | "on" | "blocked" | "home-screen" | "impossible";

const keyBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Notifications on the phone or computer that is showing this page. */
function PushRow({ publicKey }: { publicKey: string }) {
  const [state, setState] = React.useState<PushState>("checking");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    (async (): Promise<PushState> => {
      if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
        // iPhones and iPads only allow notifications for pages on the home screen
        const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        return apple ? "home-screen" : "impossible";
      }
      if (Notification.permission === "denied") return "blocked";
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      return sub && (await isPushDeviceOn(sub.endpoint)) ? "on" : "off";
    })()
      .catch((): PushState => "off")
      .then((s) => active && setState(s));
    return () => {
      active = false;
    };
  }, []);

  const work = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    await fn().catch(() => setError("Your browser didn't allow it. Try again, or use another browser."));
    setBusy(false);
  };

  const turnOn = () =>
    work(async () => {
      const answer = await Notification.requestPermission();
      if (answer === "denied") return setState("blocked");
      if (answer !== "granted") return;
      await navigator.serviceWorker.register("/push-worker.js");
      const { pushManager } = await navigator.serviceWorker.ready;
      // An old one may belong to another account or another key
      await (await pushManager.getSubscription())?.unsubscribe();
      const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      const { endpoint, keys } = sub.toJSON();
      const res = await addPushDevice({ endpoint: endpoint ?? "", p256dh: keys?.p256dh ?? "", auth: keys?.auth ?? "" });
      if (res.success) return setState("on");
      await sub.unsubscribe();
      setError(res.error ?? "Something went wrong.");
    });

  const turnOff = () =>
    work(async () => {
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      if (sub) {
        const res = await removePushDevice(sub.endpoint);
        if (!res.success) return setError(res.error ?? "Something went wrong.");
        await sub.unsubscribe();
      }
      setState("off");
    });

  const text: Record<PushState, string> = {
    checking: "Checking this device…",
    off: "Free, with nothing to install. Turn it on once on each phone or computer you use.",
    on: "Alerts pop up on this device, even when Pulse is closed.",
    blocked: "This browser blocks notifications from Pulse. Allow them in the site settings next to the address, then reload this page.",
    "home-screen": "On iPhone and iPad, first add Pulse to your home screen: press Share, then Add to Home Screen. Open Pulse from there and come back to this page.",
    impossible: "This browser can't show notifications. Try Chrome, Edge, Firefox or Safari.",
  };

  return (
    <div className={BOX}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-xs font-semibold text-foreground">Notifications on this device</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{text[state]}</p>
        </div>
        {state === "off" && <Button type="button" size="sm" disabled={busy} onClick={turnOn}>{busy ? "Working…" : "Turn on"}</Button>}
        {state === "on" && (
          <div className="flex items-center gap-3">
            <Connected>On</Connected>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={turnOff}>{busy ? "Working…" : "Turn off"}</Button>
          </div>
        )}
      </div>
      {error && <Problem>{error}</Problem>}
    </div>
  );
}

function TestAlert() {
  const [busy, setBusy] = React.useState(false);
  const [results, setResults] = React.useState<TestAlertResult[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    setResults(null);
    const res = await sendTestAlert().catch(() => ({ results: undefined, error: "Something went wrong. Try again." }));
    if (res.results) setResults(res.results);
    else setError(res.error ?? "Something went wrong.");
    setBusy(false);
  };
  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-foreground">Do alerts reach you?</p>
          <p className="text-[11px] text-muted-foreground">Sends one harmless test, then tells you if it arrived.</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={run} disabled={busy}>{busy ? "Waiting for it to arrive…" : "Send a test alert"}</Button>
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {results && (
        <ul role="status" className="space-y-2">
          {results.map((r) => (
            <li key={r.place} className="flex items-start gap-2.5 text-xs leading-relaxed">
              <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[r.state])} />
              <span className="min-w-0 break-words text-muted-foreground"><span className="font-medium text-foreground">{r.place}:</span> {r.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TelegramRow({ connected, onChange }: { connected: boolean; onChange: (c: boolean) => void }) {
  const [link, setLink] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const changed = React.useRef(onChange);
  changed.current = onChange;

  // While the person is over in Telegram, notice by itself when they press Start
  React.useEffect(() => {
    if (!link || connected) return;
    const stop = Date.now() + 15 * 60_000;
    const timer = window.setInterval(async () => {
      if (Date.now() > stop) return setLink(null);
      if (!document.hidden && (await isTelegramConnected().catch(() => false))) {
        setLink(null);
        changed.current(true);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [link, connected]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    const res = await startTelegram().catch(() => ({ link: undefined, error: "Something went wrong. Try again." }));
    if (res.link) setLink(res.link);
    else setError(res.error ?? "Something went wrong.");
    setBusy(false);
  };
  const disconnect = async () => {
    setBusy(true);
    setError(null);
    const res = await disconnectTelegram().catch(() => ({ success: false, error: "Something went wrong. Try again." }));
    if (res.success) onChange(false);
    else setError(res.error ?? "Something went wrong.");
    setBusy(false);
  };

  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold text-foreground">Telegram</span>
        {connected && (
          <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" /> Connected
          </span>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {connected ? "Alerts arrive as a message on your phone." : link ? "Open Telegram and press Start. This page notices by itself." : "Free, and the easiest way to get alerts on your phone. You only need the Telegram app."}
      </p>
      {connected ? (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={disconnect}>Disconnect</Button>
      ) : link ? (
        <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Open Telegram</a>
      ) : (
        <Button type="button" size="sm" disabled={busy} onClick={connect}>{busy ? "Working…" : "Connect Telegram"}</Button>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-1 text-xs text-red-500">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border/60 p-3">
      <span>
        <span className="block text-xs font-semibold text-foreground">{label}</span>
        <span className="block text-[11px] text-muted-foreground">{hint}</span>
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 rounded border-border" />
    </label>
  );
}

export function NotificationSettingsPanel() {
  const [s, setS] = React.useState<NotificationSettings | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    getNotificationSettings()
      .then((res) => {
        if (!active) return;
        if (res.data) setS(res.data);
        else setError(res.error ?? "We couldn't load your notification settings.");
      })
      .catch(() => active && setError("We couldn't load your notification settings."));
    return () => {
      active = false;
    };
  }, []);

  const patch = (p: Partial<NotificationSettings>) => {
    setSaved(false);
    setS((prev) => (prev ? { ...prev, ...p } : prev));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    setSaving(true);
    setError(null);
    try {
      const res = await saveNotificationSettings({
        emailAlerts: s.emailAlerts,
        weeklyReport: s.weeklyReport,
        minSeverity: s.minSeverity,
      });
      if (res.success) setSaved(true);
      else setError(res.error ?? "We couldn't save your settings.");
    } catch {
      setError("We couldn't save your settings. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save}>
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-semibold">Notification Channels</CardTitle>
          <CardDescription className="text-xs">Where Pulse tells you when something goes wrong</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <p role="alert" className="flex items-center gap-1.5 text-xs text-red-500">
              <AlertCircle className="h-4 w-4 shrink-0" /> {error}
            </p>
          )}
          {!s && !error && <p className="text-xs text-muted-foreground">Loading…</p>}
          {s && (
            <>
              {s.unsentEmails > 0 && (
                <p role="alert" className="flex items-start gap-1.5 text-xs text-red-500">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {s.unsentEmails === 1 ? "1 alert email" : `${s.unsentEmails} alert emails`} from the last 7 days didn&apos;t go out. You can read {s.unsentEmails === 1 ? "it" : "them"} on the Alerts page.
                </p>
              )}
              <TestAlert />
              <Toggle
                label="Email alerts"
                hint={`When your app goes down, comes back or has a serious security issue. Sent to ${s.email}`}
                checked={s.emailAlerts}
                onChange={(v) => patch({ emailAlerts: v })}
              />
              <Toggle
                label="Weekly report email"
                hint="A summary of the last 7 days, every Monday"
                checked={s.weeklyReport}
                onChange={(v) => patch({ weeklyReport: v })}
              />
              {s.pushKey && <PushRow publicKey={s.pushKey} />}
              {s.telegramConnected !== null && <TelegramRow connected={s.telegramConnected} onChange={(c) => patch({ telegramConnected: c })} />}
              <div>
                <p className="mb-2 text-xs font-medium text-foreground">Team chats</p>
                <div className="divide-y divide-border/60 rounded-lg border border-border/60">
                  {(s.moreChannels ? (["slack", "discord", "teams", "google"] as const) : (["slack", "discord"] as const)).map((kind) => (
                    <ChannelRow key={kind} kind={kind} connected={s.connected[kind]} onChange={(c) => setS((prev) => prev && { ...prev, connected: { ...prev.connected, [kind]: c } })} />
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="min-severity" className="text-xs font-medium text-foreground">
                  Which alerts go to your devices and chats
                </label>
                <select
                  id="min-severity"
                  value={s.minSeverity}
                  onChange={(e) => patch({ minSeverity: e.target.value as MinSeverity })}
                  className="h-9 w-full rounded-md border border-input bg-card px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="low">All alerts, including &quot;back online&quot;</option>
                  <option value="medium">Moderate and up, including new errors (no &quot;back online&quot;)</option>
                  <option value="high">Only serious and urgent (new errors are left out)</option>
                </select>
              </div>
            </>
          )}
        </CardContent>
        <CardFooter className="flex items-center justify-end gap-3 border-t border-border/60 pt-4 sm:pt-4">
          {saved && <span role="status" className="text-xs text-emerald-600 dark:text-emerald-400">Saved</span>}
          <Button type="submit" size="sm" className="gap-1.5" disabled={!s || saving}>
            <Save className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Save"}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}
