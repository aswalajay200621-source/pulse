"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export function UptimeBarStrip({
  bars,
  className,
}: {
  bars: { day: string; status: "up" | "degraded" | "down" }[];
  className?: string;
}) {
  return (
    <div className={cn("w-full space-y-2", className)}>
      <div className="flex h-7 w-full items-stretch gap-1 sm:gap-1.5">
        {bars.map((bar, i) => {
          let bgClass = "bg-emerald-500 hover:bg-emerald-400";
          if (bar.status === "degraded") bgClass = "bg-amber-500 hover:bg-amber-400";
          if (bar.status === "down") bgClass = "bg-rose-500 hover:bg-rose-400";

          return (
            <div
              key={i}
              className="group relative flex-1"
            >
              <div
                className={cn(
                  "h-full w-full rounded-sm opacity-85 transition-opacity group-hover:opacity-100",
                  bgClass
                )}
              />
              <div className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-foreground px-1.5 py-0.5 text-[10px] font-medium text-background opacity-0 shadow-md transition-opacity group-hover:opacity-100 z-20">
                {bar.day}: {bar.status.toUpperCase()}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-[11px] font-mono text-muted-foreground">
        <span>30 days ago</span>
        <span className="text-emerald-500 dark:text-emerald-400 font-medium">
          {bars.length > 0
            ? `${Math.round((bars.filter((b) => b.status === "up").length / bars.length) * 100)}% online`
            : "No data yet"}
        </span>
        <span>Today</span>
      </div>
    </div>
  );
}
