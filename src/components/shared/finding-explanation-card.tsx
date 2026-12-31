"use client";

import * as React from "react";
import type { ExplainedFinding } from "@/lib/explanations/engine";
import { FixButton } from "@/components/shared/fix-button";
import { ChevronDown, ChevronRight, Info } from "lucide-react";

interface FindingExplanationCardProps {
  explained: ExplainedFinding;
  app?: { name: string; url: string } | null;
}

export function FindingExplanationCard({ explained, app }: FindingExplanationCardProps) {
  const [showTechnical, setShowTechnical] = React.useState(false);

  return (
    <div className="mt-3 space-y-2.5 text-xs">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-sm:gap-3.5">
        <div className="rounded-md border border-border/50 bg-muted/20 p-2.5 max-sm:border-0 max-sm:bg-transparent max-sm:p-0">
          <div className="font-semibold text-foreground mb-0.5">What is it?</div>
          <p className="text-muted-foreground leading-relaxed">{explained.whatHappened}</p>
        </div>
        <div className="rounded-md border border-border/50 bg-muted/20 p-2.5 max-sm:border-0 max-sm:bg-transparent max-sm:p-0">
          <div className="font-semibold text-foreground mb-0.5">Why does it matter?</div>
          <p className="text-muted-foreground leading-relaxed">{explained.whyItMatters}</p>
        </div>
        <div className="rounded-md border border-border/50 bg-muted/20 p-2.5 max-sm:border-0 max-sm:bg-transparent max-sm:p-0">
          <div className="font-semibold text-foreground mb-0.5">What could happen?</div>
          <p className="text-muted-foreground leading-relaxed">{explained.whatCouldHappen}</p>
        </div>
        <div className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-2.5 max-sm:border-0 max-sm:bg-transparent max-sm:p-0">
          <div className="font-semibold text-foreground mb-0.5">How do I fix it?</div>
          <p className="text-muted-foreground leading-relaxed">{explained.howToFix}</p>
        </div>
      </div>

      {app && (
        <div className="flex flex-wrap items-center gap-3">
          <FixButton fix={{ appName: app.name, appUrl: app.url, problem: explained.plainTitle, meaning: `${explained.whatHappened} ${explained.whyItMatters}`, where: explained.affectedTarget, change: `${explained.howToFix}\n${explained.developerFix}` }} />
        </div>
      )}

      {/* Collapsible Technical Details */}
      <div className="rounded-md border border-border/50 bg-muted/10">
        <button
          type="button"
          onClick={() => setShowTechnical((v) => !v)}
          className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-mono text-muted-foreground hover:text-foreground transition-colors"
        >
          <span className="flex items-center gap-1.5">
            {showTechnical ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <Info className="h-3 w-3" />
            Details for your developer
          </span>
          
        </button>

        {showTechnical && (
          <div className="border-t border-border/50 px-3 py-2.5 space-y-1.5 font-mono text-[11px] text-muted-foreground">
            <div>
              <span className="text-foreground">Problem:</span> {explained.title}. {explained.technicalDetails}
            </div>
            <div>
              <span className="text-foreground">Fix:</span> {explained.developerFix}
            </div>
            {explained.affectedTarget && (
              <div>
                <span className="text-foreground">Where:</span>{" "}
                {explained.affectedTarget}
              </div>
            )}
            {explained.timestamp && (
              <div>
                <span className="text-foreground">Found:</span>{" "}
                {new Date(explained.timestamp).toLocaleString()}
              </div>
            )}
            <div>
              <span className="text-foreground">Check:</span> {explained.ruleId} ({explained.detectionSource})
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
