"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { SiteViewer } from "@/components/shared/site-viewer";
import { Code, CopyButton, Fold, List, Note, Row, SELECT, Section } from "@/components/shared/panel";
import { getSetupInfo, detectFramework, verifySetup, type SetupInfo, type VerifyCheck } from "@/app/actions/setup";
import { FRAMEWORKS, buildSetupPrompt, buildSetupSteps, type Framework } from "@/lib/setup/templates";

interface Props {
  applicationId: string;
}

export function SetupAssistant({ applicationId }: Props) {
  const [info, setInfo] = React.useState<SetupInfo | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [framework, setFramework] = React.useState<Framework>("nextjs-app");
  const [detected, setDetected] = React.useState<{ framework: Framework | null; installed: boolean } | null>(null);
  const [verifying, setVerifying] = React.useState(false);
  const [checks, setChecks] = React.useState<VerifyCheck[] | null>(null);
  const [viewing, setViewing] = React.useState(false);
  const [verifyError, setVerifyError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await getSetupInfo(applicationId);
      if (cancelled) return;
      if (res.success) setInfo(res.data);
      else setError(res.error);
      const det = await detectFramework(applicationId);
      if (cancelled || !det.success) return;
      setDetected(det.data);
      if (det.data.framework) setFramework(det.data.framework);
    })();
    return () => {
      cancelled = true;
    };
  }, [applicationId]);

  const runVerify = async () => {
    setVerifying(true);
    setVerifyError(null);
    const res = await verifySetup(applicationId, framework);
    if (res.success) setChecks(res.data);
    else setVerifyError(res.error);
    setVerifying(false);
  };

  if (error) return <Note tone="bad">We couldn&apos;t prepare the setup: {error}</Note>;
  if (!info) return <Note>Loading...</Note>;

  const opts = { key: info.key, pulseOrigin: info.pulseOrigin };
  const steps = buildSetupSteps(framework, opts);
  const prompt = buildSetupPrompt(framework, opts);
  const fw = FRAMEWORKS.find((f) => f.id === framework);
  const verifyUrl = info.appOrigin + "/?pulse_verify=1";

  const found = FRAMEWORKS.find((f) => f.id === detected?.framework)?.label;

  return (
    <>
      <Section
        title="1. What is your app built with?"
        hint={detected?.installed ? "The Pulse script is already on your site." : found ? `It looks like ${found}.` : "Not sure? Ask whoever built it."}
      >
        <select aria-label="What your app is built with" value={framework} onChange={(e) => { setFramework(e.target.value as Framework); setChecks(null); }} className={SELECT}>
          {FRAMEWORKS.map((f) => (
            <option key={f.id} value={f.id}>{f.label}</option>
          ))}
        </select>
        {fw && <Note>{fw.hint}</Note>}
      </Section>

      <Section title="2. Add Pulse to your app" hint="Copy these instructions into an AI coding tool such as Claude Code, Cursor or Copilot. Your key is already in them.">
        <CopyButton text={prompt} label="Copy instructions" variant="default" />
        <List>
          <Fold title="Or add the code yourself" value={`${steps.length} ${steps.length === 1 ? "step" : "steps"}`}>
            {steps.map((s, i) => (
              <Code key={s.title} title={`Step ${i + 1}: ${s.title}`} hint={s.where} code={s.code} />
            ))}
          </Fold>
        </List>
      </Section>

      <Section title="3. Check that it works" hint="Put your app live first. Pulse then shows your site for a moment. Close it, and Pulse checks everything. Tests never send you an alert.">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setViewing(true)} disabled={verifying}>{verifying ? "Checking..." : "Test my site"}</Button>
          {checks && <Button size="sm" variant="outline" onClick={runVerify} disabled={verifying}>Check again</Button>}
        </div>
        {viewing && (
          <SiteViewer
            title="Your site"
            url={verifyUrl}
            applicationId={applicationId}
            onClose={() => {
              setViewing(false);
              runVerify();
            }}
          />
        )}
        {verifyError && <Note tone="bad">{verifyError}</Note>}
        {checks && (
          <List>
            {checks.map((c) => (
              <Row key={c.id} tone={c.ok == null ? "off" : c.ok ? "ok" : "bad"} title={c.label} note={c.detail} />
            ))}
          </List>
        )}
      </Section>
    </>
  );
}
