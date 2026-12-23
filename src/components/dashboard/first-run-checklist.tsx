"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  getChecklistState,
  skipChecklistStep,
  dismissChecklist,
  type ChecklistState,
} from "@/app/actions/checklist";
import { Check, ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";

export function FirstRunChecklist() {
  const [state, setState] = React.useState<ChecklistState | null>(null);
  const [open, setOpen] = React.useState(false);

  const load = React.useCallback(async () => {
    const res = await getChecklistState();
    if (res.data) setState(res.data);
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  if (!state || state.dismissed || !state.hasApps || state.allDone) return null;

  const isDone = (s: ChecklistState["steps"][number]) => s.completed || (s.optional && s.skipped);
  const doneCount = state.steps.filter(isDone).length;
  const next = state.steps.find((s) => !isDone(s));
  if (!next) return null;

  const handleSkip = async (stepId: string) => {
    await skipChecklistStep(stepId);
    await load();
  };

  const handleDismiss = async () => {
    await dismissChecklist();
    setState((prev) => (prev ? { ...prev, dismissed: true } : prev));
  };

  const linkButton = "inline-flex h-8 shrink-0 items-center rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <section aria-label="Finish setting up" className="overflow-hidden rounded-xl border border-border/70 bg-card">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4 px-4 py-4 sm:px-6">
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-[13px] text-muted-foreground">Finish setting up, {doneCount} of {state.steps.length} done</p>
          <p className="mt-0.5 text-sm font-medium text-foreground">Next: {next.title}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)} className="gap-1.5 text-muted-foreground">
            {open ? "Hide steps" : "All steps"} <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
          </Button>
          <Link href={next.href} className={cn(linkButton, "bg-primary text-primary-foreground hover:bg-primary/90")}>Do it now</Link>
          <Button size="icon" variant="ghost" aria-label="Hide setup" onClick={handleDismiss} className="h-8 w-8 text-muted-foreground"><X className="h-4 w-4" /></Button>
        </div>
      </div>
      <div aria-hidden className="h-0.5 bg-border/70">
        <div className="h-full bg-primary transition-all" style={{ width: `${(doneCount / state.steps.length) * 100}%` }} />
      </div>
      {open && (
        <ol className="divide-y divide-border/60">
          {state.steps.map((step) => {
            const done = isDone(step);
            return (
              <li key={step.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-6">
                <span aria-hidden className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full border", done ? "border-transparent bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "border-border")}>
                  {done && <Check className="h-3 w-3" />}
                </span>
                <div className="min-w-0 flex-1 basis-48">
                  <p className={cn("text-sm font-medium leading-5", done ? "text-muted-foreground" : "text-foreground")}>{step.title}</p>
                  {!done && <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{step.description}</p>}
                </div>
                {done ? (
                  <span className="text-[13px] text-muted-foreground">{step.completed ? "Done" : "Skipped"}</span>
                ) : (
                  <div className="flex items-center gap-1">
                    {step.optional && <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => handleSkip(step.id)}>Skip</Button>}
                    <Link href={step.href} className={cn(linkButton, "border border-border hover:bg-accent")}>Open</Link>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
