"use client";

import * as React from "react";
import { ChevronDown, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The building blocks of every branch window: space and thin lines instead of boxes.
 * Results come first as rows; settings and code sit in rows that open on click.
 */
export type Tone = "ok" | "warn" | "bad" | "off";

const DOT: Record<Tone, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-400",
  bad: "bg-rose-500 dark:bg-rose-400",
  off: "bg-muted-foreground/40",
};
export const TONE_TEXT: Record<Tone, string> = {
  ok: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-600 dark:text-amber-400",
  bad: "text-rose-600 dark:text-rose-400",
  off: "text-muted-foreground",
};

export const severityTone = (severity: string): Tone =>
  severity === "critical" || severity === "high" ? "bad" : severity === "medium" ? "warn" : "off";

export const dateTime = (at: string | number) => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export function Panel({ children }: { children: React.ReactNode }) {
  return <div className="space-y-8 text-sm">{children}</div>;
}

export function Section({ title, hint, action, className, children }: { title?: string; hint?: React.ReactNode; action?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <section className={cn("space-y-4", className)}>
      {(title || hint || action) && (
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 max-w-xl">
            {title && <h3 className="text-sm font-semibold text-foreground">{title}</h3>}
            {hint && <p className={cn("text-[13px] leading-relaxed text-muted-foreground", title && "mt-1")}>{hint}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Rows with a thin line between them. Holds `Row` and `Fold`. */
export function List({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-border/60 border-y border-border/60">{children}</div>;
}

function RowText({ tone, title, note, value, valueTone = tone }: { tone?: Tone; title: React.ReactNode; note?: React.ReactNode; value?: React.ReactNode; valueTone?: Tone }) {
  return (
    <>
      {tone && <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 self-start rounded-full", DOT[tone])} />}
      <span className="min-w-0 flex-1">
        <span className="block break-words font-medium leading-5 text-foreground">{title}</span>
        {note && <span className="mt-0.5 block break-words text-[13px] font-normal leading-5 text-muted-foreground">{note}</span>}
      </span>
      {value != null && <span className={cn("shrink-0 text-[13px] font-normal tabular-nums", valueTone ? TONE_TEXT[valueTone] : "text-muted-foreground")}>{value}</span>}
    </>
  );
}

type RowProps = React.ComponentProps<typeof RowText>;

export function Row({ children, ...text }: RowProps & { children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-3.5">
      <RowText {...text} />
      {children}
    </div>
  );
}

/** A row that opens to show more. */
export function Fold({ defaultOpen, onOpen, children, ...text }: RowProps & { defaultOpen?: boolean; onOpen?: () => void; children: React.ReactNode }) {
  return (
    <details open={defaultOpen} onToggle={(e) => e.target === e.currentTarget && e.currentTarget.open && onOpen?.()}>
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-sm py-3.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <RowText {...text} />
        <ChevronDown aria-hidden className="panel-chevron h-4 w-4 shrink-0 text-muted-foreground transition-transform" />
      </summary>
      <div className={cn("space-y-5 pb-6 pt-1", text.tone && "pl-5")}>{children}</div>
    </details>
  );
}

/** A small heading with text under it, for the inside of a `Fold`. */
export function Point({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      <div className="mt-0.5 break-words text-[13px] leading-relaxed text-muted-foreground">{children}</div>
    </div>
  );
}

export function Note({ tone, children }: { tone?: Tone; children: React.ReactNode }) {
  return <p role={tone === "bad" ? "alert" : "status"} className={cn("text-[13px] leading-relaxed", tone ? TONE_TEXT[tone] : "text-muted-foreground")}>{children}</p>;
}

export function CopyButton({ text, label = "Copy", variant = "outline" }: { text: string; label?: string; variant?: "default" | "outline" | "ghost" }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      className="shrink-0 gap-1.5"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          },
          () => setCopied(false)
        )
      }
    >
      <Copy className="h-3.5 w-3.5" /> {copied ? "Copied" : label}
    </Button>
  );
}

/** One line to copy, such as a link or a key. */
export function CopyLine({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code title={text} className="min-w-0 flex-1 basis-56 truncate rounded-md bg-muted px-3 py-2 font-mono text-xs text-foreground">{text}</code>
      <CopyButton text={text} />
      {children}
    </div>
  );
}

/** Code to paste. Long lines wrap, so there is never a sideways scrollbar. */
export function Code({ title, hint, code }: { title: string; hint?: string; code: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-foreground">{title}</p>
          {hint && <p className="text-[13px] leading-relaxed text-muted-foreground">{hint}</p>}
        </div>
        <CopyButton text={code} variant="ghost" />
      </div>
      <pre className="whitespace-pre-wrap rounded-md bg-muted p-4 font-mono text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]">{code}</pre>
    </div>
  );
}

export function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="block text-[13px] font-medium text-foreground">{label}</span>
      {children}
      {hint && <span className="block text-xs leading-relaxed text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function CheckField({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-5 text-foreground">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
      <span>{children}</span>
    </label>
  );
}

export const SELECT = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
