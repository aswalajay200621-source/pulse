"use client";

import * as React from "react";
import { ListFilter, MoreVertical, Power, RefreshCw, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MapFilter } from "./app-map";

/** The app page's buttons on phones: "Check now" stays visible, the rest open from a small menu. */
export function PhoneActions({ checking, disabled, enabled, unfinished, filter, onCheck, onSetup, onToggle, onFilter, onDelete }: {
  checking: boolean;
  disabled: boolean;
  enabled: boolean;
  unfinished: boolean;
  filter: MapFilter;
  onCheck: () => void;
  onSetup: () => void;
  onToggle: () => void;
  onFilter: (value: MapFilter) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const item = (Icon: typeof Power, label: string, run: () => void, className?: string) => (
    <li>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setOpen(false);
          run();
        }}
        className={cn("flex h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-foreground active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50", className)}
      >
        <Icon aria-hidden className="h-4 w-4 shrink-0" /> {label}
      </button>
    </li>
  );

  return (
    <div ref={box} className="relative flex shrink-0 items-center gap-2 sm:hidden">
      <Button size="icon" variant="outline" onClick={onCheck} disabled={disabled} aria-label={checking ? "Checking your site" : "Check now"}>
        <RefreshCw className={cn("h-4 w-4", checking && "animate-spin")} />
      </Button>
      <Button ref={trigger} size="icon" variant="outline" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={unfinished ? "More, setup isn't finished" : "More"} className={cn("relative", (open || filter === "failing") && "bg-accent")}>
        <MoreVertical className="h-4 w-4" />
        {unfinished && <span aria-hidden className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background" />}
      </Button>
      {open && (
        <ul className="absolute right-0 top-full z-30 mt-2 w-56 rounded-xl border border-border bg-card p-1.5 shadow-lg">
          {unfinished && item(Wand2, "Finish setup", onSetup)}
          {item(ListFilter, filter === "failing" ? "Show all branches" : "Show failing only", () => onFilter(filter === "failing" ? "all" : "failing"))}
          {item(Power, enabled ? "Pause checks" : "Resume checks", onToggle)}
          {item(Trash2, "Delete app", onDelete, "text-rose-600 dark:text-rose-400")}
        </ul>
      )}
    </div>
  );
}
