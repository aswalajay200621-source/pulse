import Link from "next/link";
import type { ReactNode } from "react";
import { LogoLink } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { ArrowLeft } from "lucide-react";
import { LEGAL_UPDATED, legalContact } from "@/lib/legal";

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="sticky top-0 z-40 w-full border-b border-border/70 bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <LogoLink href="/" />
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link href="/" className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1">
              <ArrowLeft className="h-3 w-3" /> Back
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 py-12 md:py-16">
        <article className="mx-auto max-w-3xl px-4 sm:px-6">
          <h1 className="text-3xl font-bold tracking-tight text-foreground mb-2">{title}</h1>
          <p className="text-xs text-muted-foreground mb-8">Last updated: {LEGAL_UPDATED}</p>
          <div className="space-y-7 text-sm text-muted-foreground leading-relaxed">{children}</div>
        </article>
      </main>

      <footer className="border-t border-border/70 py-8 bg-card/20 text-center text-xs text-muted-foreground space-x-3">
        <span>© {new Date().getFullYear()} PULSE</span>
        <Link href="/terms" className="hover:text-foreground">Terms</Link>
        <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
      </footer>
    </div>
  );
}

export function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-foreground mb-2">
        {n}. {title}
      </h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc pl-5 space-y-1.5">{children}</ul>;
}

/** Contact line: the configured email, or a clear note while it isn't set. */
export function ContactEmail() {
  const { email } = legalContact();
  return email ? (
    <a className="text-foreground underline" href={`mailto:${email}`}>{email}</a>
  ) : (
    <span className="text-foreground">our contact email (being set up; it will appear here shortly)</span>
  );
}
