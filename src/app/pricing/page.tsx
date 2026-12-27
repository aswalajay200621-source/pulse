import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { LogoLink } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { ServerAccountHeader } from "@/components/shared/server-account-header";

export const metadata: Metadata = {
  title: "Pricing | Pulse",
  description: "Pulse is free during the beta. No credit card needed.",
};

const INCLUDED = [
  "Up to 3 apps",
  "Checks that your site, backend and database work",
  "Error reports for JavaScript, Node.js, Python and PHP",
  "Real page speed from your visitors",
  "Security scans, plus Deep Scan on domains you own",
  "Public status pages and badges",
  "Scheduled job checks and planned maintenance",
  "Alerts by email, on your phone, and in Slack, Discord, Teams or Google Chat",
  "Weekly report",
  "30 days of error and performance history",
];

const QUESTIONS = [
  { q: "Will it stay free?", a: "Paid plans may come after the beta. You won't be charged unless you choose one yourself." },
  { q: "Do I need a credit card?", a: "No. Pulse doesn't ask for payment details." },
  {
    q: "How do bounties work?",
    a: "Pulse doesn't handle bounty payments during the beta. The owner and the fixer agree on payment directly.",
  },
];

export default function PricingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-border/70">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <LogoLink href="/" />
          <ServerAccountHeader />
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-14 sm:px-6 md:py-20">
        <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">Free during the beta</h1>
        <p className="mt-3 text-base text-muted-foreground">One plan with everything in it. No credit card.</p>

        <section className="mt-10 rounded-xl border border-border/80 bg-card p-6 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border/60 pb-6">
            <div>
              <h2 className="text-base font-semibold text-foreground">Beta</h2>
              <p className="mt-1 text-3xl font-bold text-foreground">₹0</p>
            </div>
            <Link href="/register">
              <Button className="gap-2">
                Create a free account <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>
          <ul className="mt-6 grid gap-3 text-sm text-foreground sm:grid-cols-2">
            {INCLUDED.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> {item}
              </li>
            ))}
          </ul>
        </section>

        <dl className="mt-12 space-y-6">
          {QUESTIONS.map(({ q, a }) => (
            <div key={q}>
              <dt className="text-sm font-semibold text-foreground">{q}</dt>
              <dd className="mt-1 text-sm text-muted-foreground">{a}</dd>
            </div>
          ))}
        </dl>
      </main>

      <footer className="border-t border-border/70 py-8 text-xs text-muted-foreground">
        <div className="flex justify-center gap-4">
          <Link href="/" className="hover:text-foreground">Home</Link>
          <Link href="/terms" className="hover:text-foreground">Terms</Link>
          <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
        </div>
      </footer>
    </div>
  );
}
