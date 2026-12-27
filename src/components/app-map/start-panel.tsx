"use client";

import * as React from "react";
import type { AppMapData } from "@/app/actions/app-map";
import { scanApplicationExpiries } from "@/app/actions/expiry";
import { probeApplicationNow } from "@/app/actions/monitoring";
import { triggerManualScan } from "@/app/actions/security";
import { detectFramework, getSetupInfo, type SetupInfo } from "@/app/actions/setup";
import { SetupCheck } from "@/components/code-health/setup-check";
import { CopyButton, Field, List, Note, Panel, Row, SELECT, Section, type Tone } from "@/components/shared/panel";
import type { BranchId, BranchState } from "@/lib/app-map";
import { buildQuickPrompt } from "@/lib/setup/quick-prompt";
import { FRAMEWORKS, type Framework } from "@/lib/setup/templates";

const FIRST: { id: BranchId; title: string; busy: string }[] = [
  { id: "monitoring", title: "Is it online?", busy: "Opening your site..." },
  { id: "expiry", title: "Is anything about to run out?", busy: "Looking up your certificate and web address..." },
  { id: "security", title: "Is it safe?", busy: "Looking for weak spots..." },
];
const TONE: Record<BranchState, Tone> = { ok: "ok", warn: "warn", bad: "bad", off: "off", info: "off", unknown: "off" };

/** The first two minutes: results from the web address alone, then one copy-paste that connects the rest. */
export function StartPanel({ data, onChanged }: { data: AppMapData; onChanged: () => void | Promise<void> }) {
  const id = data.app.id;
  const branch = (b: BranchId) => data.branches.find((x) => x.id === b);
  // Only a new app needs its first checks; reopening this window later must not scan again
  const [fresh] = React.useState(() => !data.lastScanAt);
  const [step, setStep] = React.useState(fresh ? 0 : FIRST.length);
  const [failed, setFailed] = React.useState<Record<string, boolean>>({});
  const [info, setInfo] = React.useState<SetupInfo | null>(null);
  const [framework, setFramework] = React.useState<Framework | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const started = React.useRef(false);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      if (fresh) {
        const runs = [
          async () => (await probeApplicationNow(id)).success,
          async () => !(await scanApplicationExpiries()).error,
          async () => !(await triggerManualScan(id)).error,
        ];
        for (let i = 0; i < runs.length; i++) {
          const ok = await runs[i]().catch(() => false);
          if (!ok) setFailed((f) => ({ ...f, [FIRST[i].id]: true }));
          await onChanged();
          setStep(i + 1);
        }
      }
      const [setup, found] = [await getSetupInfo(id), await detectFramework(id)];
      if (setup.success) setInfo(setup.data);
      else setError(setup.error);
      setFramework((found.success && found.data.framework) || "html");
    })().catch(() => setError("Something went wrong. Close this window and open it again."));
  }, [fresh, id, onChanged]);

  return (
    <Panel>
      <Section title="1. What Pulse can see already" hint="This only needed your web address. Pulse keeps checking by itself from now on.">
        <List>
          {FIRST.map((f, i) => {
            const b = branch(f.id);
            if (i > step) return <Row key={f.id} tone="off" title={f.title} value="Waiting" />;
            if (i === step) return <Row key={f.id} tone="off" title={f.title} note={f.busy} value="Checking..." />;
            if (failed[f.id] || !b) return <Row key={f.id} tone="off" title={f.title} note="This didn't finish. Pulse tries again by itself." value="Not done" />;
            return <Row key={f.id} tone={TONE[b.state]} title={f.title} note={b.detail} value={b.value} />;
          })}
        </List>
      </Section>

      <Section title="2. Connect the rest" hint="Your visitors' errors, page speed, and your backend and database. Paste these instructions into an AI coding tool such as Claude Code or Cursor, opened in your app's project. Then put your app live.">
        {error ? (
          <Note tone="bad">{error}</Note>
        ) : !info || !framework ? (
          <Note>{step < FIRST.length ? "Ready as soon as the first checks finish." : "Preparing your instructions..."}</Note>
        ) : (
          <>
            <CopyButton text={buildQuickPrompt(framework, { key: info.key, pulseOrigin: info.pulseOrigin }, info.appOrigin)} label="Copy instructions" variant="default" />
            <Field label="Your app is built with" hint="Pulse guessed this from your site. Change it if it's wrong.">
              <select value={framework} onChange={(e) => setFramework(e.target.value as Framework)} className={SELECT}>
                {FRAMEWORKS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </Field>
          </>
        )}
      </Section>

      {info && framework && (
        <Section title="3. Check that it works" hint="Do this once your app is live again. Pulse shows your site for a moment. Close it, and Pulse checks everything.">
          <SetupCheck key={framework} applicationId={id} appOrigin={info.appOrigin} framework={framework} onChanged={onChanged} />
        </Section>
      )}
    </Panel>
  );
}
