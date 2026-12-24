"use client";

import * as React from "react";
import { X } from "lucide-react";
import { canShowApp } from "@/app/actions/setup";

/**
 * Shows a page in a window inside Pulse instead of a new browser tab.
 * With `applicationId`, Pulse first asks the site whether it may be shown here; without it, `url` is one of Pulse's own pages.
 */
export function SiteViewer({ title, url, applicationId, onClose }: { title: string; url: string; applicationId?: string; onClose: () => void }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const [state, setState] = React.useState<"checking" | "show" | "blocked">(applicationId ? "checking" : "show");

  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);

  React.useEffect(() => {
    if (!applicationId) return;
    let gone = false;
    canShowApp(applicationId).then(
      (ok) => !gone && setState(ok ? "show" : "blocked"),
      () => !gone && setState("blocked")
    );
    return () => {
      gone = true;
    };
  }, [applicationId]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onCancel={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === ref.current) ref.current?.close();
      }}
      className="m-auto h-[88dvh] w-[calc(100vw-1.5rem)] max-w-6xl overflow-hidden rounded-xl border border-border/80 bg-card p-0 text-foreground shadow-xl backdrop:bg-black/70"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-border/70 py-2.5 pl-4 pr-2.5 sm:pl-5">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{title}</h2>
            <p className="truncate text-xs text-muted-foreground">{url.replace(/^https?:\/\//, "").replace(/[/?]*(\?.*)?$/, "")}</p>
          </div>
          <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="h-4 w-4" />
          </button>
        </div>
        {state === "show" ? (
          // No allow-top-navigation: the site can't take the person away from Pulse
          <div className="relative min-h-0 flex-1">
            <iframe title={title} src={url} onLoad={() => setLoaded(true)} sandbox="allow-scripts allow-same-origin allow-forms" referrerPolicy="no-referrer" className="h-full w-full border-0 bg-white" />
            {!loaded && <p role="status" className="absolute inset-0 flex items-center justify-center bg-card text-sm text-muted-foreground">Opening...</p>}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-center">
            {state === "checking" ? (
              <p role="status" className="text-sm text-muted-foreground">Opening...</p>
            ) : (
              <div className="max-w-sm">
                <p className="text-sm font-medium">This site can&apos;t be shown inside Pulse</p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                  It didn&apos;t answer, or it doesn&apos;t let other sites show it. That second one is a good safety setting, so keep it.
                </p>
                <a href={url} target="_blank" rel="noopener noreferrer" className="mt-4 inline-block text-[13px] font-medium underline underline-offset-4">Open it in a new tab</a>
              </div>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
