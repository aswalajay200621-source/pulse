"use client";

import * as React from "react";
import { finishSetup, type VerifyCheck } from "@/app/actions/setup";
import { List, Note, Row } from "@/components/shared/panel";
import { SiteViewer } from "@/components/shared/site-viewer";
import { Button } from "@/components/ui/button";
import type { Framework } from "@/lib/setup/templates";

/** Shows the site for a moment, then checks that everything arrives. Turns on the backend check if its page works. */
export function SetupCheck({ applicationId, appOrigin, framework, onChanged }: { applicationId: string; appOrigin: string; framework: Framework; onChanged?: () => void }) {
  const [checks, setChecks] = React.useState<VerifyCheck[] | null>(null);
  const [turnedOn, setTurnedOn] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [viewing, setViewing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    const res = await finishSetup(applicationId, framework).catch(() => null);
    if (res?.success) {
      setChecks(res.data.checks);
      if (res.data.backendTurnedOn) setTurnedOn(true);
      onChanged?.();
    } else setError(res?.error ?? "The check didn't run. Try again.");
    setBusy(false);
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setViewing(true)} disabled={busy}>{busy ? "Checking..." : "Test my site"}</Button>
        {checks && <Button size="sm" variant="outline" onClick={run} disabled={busy}>Check again</Button>}
      </div>
      {viewing && (
        <SiteViewer
          title="Your site"
          url={`${appOrigin}/?pulse_verify=1`}
          applicationId={applicationId}
          onClose={() => {
            setViewing(false);
            run();
          }}
        />
      )}
      {error && <Note tone="bad">{error}</Note>}
      {turnedOn && <Note tone="ok">Pulse now checks your backend and database every few minutes too.</Note>}
      {checks && (
        <List>
          {checks.map((c) => (
            <Row key={c.id} tone={c.ok == null ? "off" : c.ok ? "ok" : "bad"} title={c.label} note={c.detail} />
          ))}
        </List>
      )}
    </>
  );
}
