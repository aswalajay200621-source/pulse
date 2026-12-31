import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface StatCardProps {
  title: string;
  value: string | number;
  change?: string;
  changeType?: "positive" | "negative" | "neutral";
  subtitle?: string;
  icon?: React.ReactNode;
  className?: string;
}

/** Four numbers. Phones get one small box of 2 by 2, wider screens get separate cards. */
export function StatGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border/70 bg-border/70 sm:gap-4 sm:overflow-visible sm:rounded-none sm:border-0 sm:bg-transparent lg:grid-cols-4">
      {children}
    </div>
  );
}

export function StatCard({
  title,
  value,
  change,
  changeType = "neutral",
  subtitle,
  icon,
  className,
}: StatCardProps) {
  const changeColors = {
    positive: "text-emerald-600 dark:text-emerald-400",
    negative: "text-rose-600 dark:text-rose-400",
    neutral: "text-muted-foreground",
  };

  return (
    <Card className={cn("relative overflow-hidden bg-card/60 backdrop-blur-sm max-sm:rounded-none max-sm:border-0 max-sm:bg-card max-sm:shadow-none", className)}>
      <CardContent className="p-5 max-sm:p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium tracking-wide uppercase text-muted-foreground max-sm:text-[13px] max-sm:font-normal max-sm:normal-case max-sm:tracking-normal">
            {title}
          </p>
          {icon && (
            <div className="flex h-8 w-8 items-center max-sm:hidden justify-center rounded-md border border-border/60 bg-muted/40 text-muted-foreground">
              {icon}
            </div>
          )}
        </div>

        <div className="mt-2.5 flex items-baseline gap-2 max-sm:flex-wrap max-sm:gap-y-0">
          <span className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground font-mono">
            {value}
          </span>
          {change && (
            <span className={cn("text-xs font-medium", changeColors[changeType])}>
              {change}
            </span>
          )}
        </div>

        {subtitle && (
          <p className="mt-1 text-xs text-muted-foreground/80 leading-relaxed">
            {subtitle}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
