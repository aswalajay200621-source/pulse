import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Works With — Pulse",
  description:
    "How Pulse works next to tools like UptimeRobot, Better Stack and Sentry.",
};

export default function WorksWithPage() {
  return (
    <div className="max-w-2xl mx-auto px-4 py-10 space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Works With</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Pulse is focused on external health monitoring and security posture for
          your web applications. This page explains how it fits alongside other
          common tools — and when you might want to use them together.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          <em>Last reviewed: [DATE — fill in before publishing]</em>
        </p>
      </div>

      {/* What Pulse covers */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">What Pulse covers</h2>
        <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
          <li>Checks that your site is working</li>
          <li>How fast it answers, and how often it was online</li>
          <li>Reminders before your security certificate runs out</li>
          <li>Reminders before your web address runs out</li>
          <li>Basic safety checks</li>
          <li>Errors your visitors run into</li>
          <li>Alerts when a code update on GitHub fails</li>
          <li>A weekly summary by email</li>
          <li>A public status page for each app, if you want one</li>
        </ul>
      </section>

      {/* What Pulse does not cover */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">What Pulse does not cover</h2>
        <ul className="text-sm text-muted-foreground space-y-1 list-disc list-inside">
          <li>Finding out which line of code makes your server slow</li>
          <li>Collecting and searching your server&apos;s logs</li>
          <li>Clicking through your site like a real person</li>
          <li>Deciding who gets woken up at night</li>
          <li>Detailed visitor speed reports for very busy sites</li>
          <li>Alerts by phone call or text message</li>
          <li>How full or busy your server is</li>
        </ul>
      </section>

      {/* UptimeRobot */}
      <section className="space-y-2 rounded-lg border border-border/60 p-4">
        <h2 className="text-base font-semibold">Pulse + UptimeRobot</h2>
        <p className="text-sm text-muted-foreground">
          UptimeRobot checks whether your site is working, every 5 minutes on the free plan, and can call or text you. Pulse also looks at safety, errors, expiry dates and your code on GitHub.
        </p>
        <p className="text-sm text-muted-foreground">
          <strong>Use together when:</strong> you want very fast alerts or phone calls from UptimeRobot, and Pulse for everything else.
        </p>
        <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1">
          <p className="font-medium">Move your sites from UptimeRobot:</p>
          <ol className="list-decimal list-inside space-y-0.5 text-muted-foreground">
            <li>Log in → <em>My Monitors</em></li>
            <li>Click <em>Bulk Actions</em> → <em>Export Monitors</em></li>
            <li>Open the downloaded file and paste the web addresses into Pulse, under Import</li>
          </ol>
        </div>
      </section>

      {/* Better Stack */}
      <section className="space-y-2 rounded-lg border border-border/60 p-4">
        <h2 className="text-base font-semibold">Pulse + Better Stack (Uptime)</h2>
        <p className="text-sm text-muted-foreground">
          Better Stack checks your site and helps bigger teams decide who fixes what, and when. Pulse is simpler and free during the beta, for people working alone or in small teams.
        </p>
        <p className="text-sm text-muted-foreground">
          <strong>Use together when:</strong> your team already uses Better Stack, but you also want safety checks and expiry reminders.
        </p>
        <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1">
          <p className="font-medium">Move your sites from Better Stack:</p>
          <ol className="list-decimal list-inside space-y-0.5 text-muted-foreground">
            <li>Open <em>Monitors</em> in the sidebar</li>
            <li>Copy the web address of each site and paste them into Pulse, under Import</li>
          </ol>
        </div>
      </section>

      {/* Sentry */}
      <section className="space-y-2 rounded-lg border border-border/60 p-4">
        <h2 className="text-base font-semibold">Pulse + Sentry</h2>
        <p className="text-sm text-muted-foreground">
          Sentry finds errors in your app and gives developers a lot of detail about each one. Pulse also shows errors, more simply, next to whether your app is working and safe. If you have a big app with many errors, Sentry goes much deeper.
        </p>
        <p className="text-sm text-muted-foreground">
          <strong>Use together when:</strong> you want Sentry&apos;s detail on errors, and Pulse to watch whether your app works, is safe and isn&apos;t about to expire.
        </p>
      </section>

      {/* General note */}
      <section className="text-sm text-muted-foreground space-y-1">
        <p>
          Pulse isn&apos;t connected to these services. They run side by side. Their features and prices change, so check their websites before you decide.
        </p>
        <p>
          Have a tool you&apos;d like to see covered here?{" "}
          <Link href="/dashboard" className="underline underline-offset-2 hover:text-foreground">
            Open a discussion on GitHub
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
