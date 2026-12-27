"use client";

import * as React from "react";
import { Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/shared/panel";
import { buildFixPrompt, type FixProblem } from "@/lib/fix-prompt";

/** Copies ready instructions for an AI coding tool, and says where to paste them. */
export function FixButton({ fix, variant = "default" }: { fix: FixProblem; variant?: "default" | "outline" }) {
  const [state, setState] = React.useState<"idle" | "copied" | "failed">("idle");
  const copy = () => navigator.clipboard.writeText(buildFixPrompt(fix)).then(() => setState("copied"), () => setState("failed"));
  return (
    <>
      <Button type="button" size="sm" variant={variant} onClick={copy} className="shrink-0 gap-1.5">
        <Wand2 aria-hidden className="h-3.5 w-3.5" /> {state === "copied" ? "Copied" : "Fix this"}
      </Button>
      {state === "copied" && <Note tone="ok">Now paste it into an AI coding tool such as Claude Code or Cursor, opened in your app&apos;s project.</Note>}
      {state === "failed" && <Note tone="bad">Your browser didn&apos;t allow copying. Click the page once and try again.</Note>}
    </>
  );
}
