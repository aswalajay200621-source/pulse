"use client";

import { severityLabel } from "@/lib/plain-words";
import * as React from "react";
import {
  getDeepScanState,
  initDomainVerification,
  checkDomainVerification,
  recordScanConsent,
  toggleWeeklyDeepScan,
  triggerDeepScan,
  type DomainVerificationRecord,
  type DeepScanAuditRecord,
} from "@/app/actions/deep-scan";
import type { SecurityFindingRecord } from "@/app/actions/security";
import { explainFinding } from "@/lib/explanations/engine";
import { buildVerifyPrompt } from "@/lib/setup/verify-prompt";
import { Button } from "@/components/ui/button";
import { FixButton } from "@/components/shared/fix-button";
import { CheckField, CopyButton, CopyLine, Fold, List, Note, Panel, Point, Row, Section, dateTime, severityTone, type Tone } from "@/components/shared/panel";

const SCAN: Record<string, { value: string; tone: Tone }> = {
  completed: { value: "Finished", tone: "ok" },
  running: { value: "Running", tone: "off" },
  failed: { value: "Failed", tone: "bad" },
};

interface DeepScanTabProps {
  applicationId: string;
  applicationName: string;
  applicationUrl: string;
  onChanged?: () => void | Promise<void>;
}

export function DeepScanTab({
  applicationId,
  applicationName,
  applicationUrl,
  onChanged,
}: DeepScanTabProps) {
  const [verification, setVerification] = React.useState<DomainVerificationRecord | null>(null);
  const [hasConsent, setHasConsent] = React.useState(false);
  const [weeklyEnabled, setWeeklyEnabled] = React.useState(false);
  const [scans, setScans] = React.useState<DeepScanAuditRecord[]>([]);
  const [findings, setFindings] = React.useState<SecurityFindingRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    const res = await getDeepScanState(applicationId);
    if (res.error) setError("We couldn't load the scan state. Please try refreshing.");
    else {
      setVerification(res.verification ?? null);
      setHasConsent(!!res.hasConsent);
      setWeeklyEnabled(!!res.weeklyEnabled);
      setScans(res.scans ?? []);
      setFindings(res.findings ?? []);
    }
    setLoading(false);
  }, [applicationId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const isVerified =
    !!verification?.verified_at &&
    !!verification?.expires_at &&
    new Date(verification.expires_at) > new Date();

  const { hostname, origin } = React.useMemo(() => {
    try {
      return new URL(applicationUrl);
    } catch {
      return { hostname: applicationUrl, origin: applicationUrl };
    }
  }, [applicationUrl]);

  const handleInitVerify = async () => {
    setBusy(true);
    setError(null);
    const res = await initDomainVerification(applicationId);
    if (res.error) setError("We couldn't start domain verification. Please try again.");
    else if (res.verification) setVerification(res.verification);
    setBusy(false);
  };

  const handleCheckVerify = async (method: "well_known" | "dns_txt") => {
    setBusy(true);
    setError(null);
    setMessage(null);
    const res = await checkDomainVerification(applicationId, method);
    if (!res.verified) setError(res.error || "We couldn't confirm the site is yours. Check the file or the domain setting and try again.");
    else {
      setMessage("Confirmed. This lasts 30 days.");
      await load();
    }
    setBusy(false);
  };

  const handleConsent = async () => {
    setBusy(true);
    const res = await recordScanConsent(applicationId);
    if (res.error) setError("We couldn't record your consent. Please try again.");
    else setHasConsent(true);
    setBusy(false);
  };

  const handleRunScan = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    const res = await triggerDeepScan(applicationId);
    if (res.error) setError("The scan couldn't complete. Please try again.");
    else {
      setMessage("Scan finished.");
      await Promise.all([load(), onChanged?.()]);
    }
    setBusy(false);
  };

  const printReport = () => {
    // Closed rows don't print
    document.querySelectorAll<HTMLDetailsElement>("dialog[open] details").forEach((d) => (d.open = true));
    window.print();
  };

  const handleToggleWeekly = async () => {
    const next = !weeklyEnabled;
    setWeeklyEnabled(next);
    await toggleWeeklyDeepScan(applicationId, next);
  };

  if (loading) return <Note>Loading...</Note>;

  const ready = isVerified && hasConsent;
  return (
    <Panel>
      {error && <Note tone="bad">{error}</Note>}
      {message && <Note tone="ok">{message}</Note>}

      {!isVerified && (
        <Section title="Step 1 of 2: prove the site is yours" hint="This stops people from scanning sites they don't own. You repeat it every 30 days.">
          {!verification ? (
            <Button size="sm" onClick={handleInitVerify} disabled={busy}>Get my code</Button>
          ) : (
            <>
              <Note>Your site needs a small file with a code in it. Choose one way to add it.</Note>
              <List>
                <Fold title="Let an AI tool do it" note="The easiest way" defaultOpen>
                  <Note>Copy these instructions into an AI coding tool such as Claude Code, Cursor or Copilot, opened in your website&apos;s project. Your code is already in them.</Note>
                  <CopyButton text={buildVerifyPrompt({ origin, token: verification.token })} label="Copy instructions" variant="default" />
                  <Note>When it&apos;s done, put your site live, then press the button. Pulse finds the file and checks it for you.</Note>
                  <Button size="sm" variant="outline" onClick={() => handleCheckVerify("well_known")} disabled={busy}>{busy ? "Checking..." : "Check the file"}</Button>
                </Fold>
                <Fold title="Or add the file yourself">
                  <Note>Make a text file with only this code in it:</Note>
                  <CopyLine text={verification.token} />
                  <Note>Save it in your website&apos;s public folder with this folder and file name:</Note>
                  <CopyLine text=".well-known/pulse-verify.txt" />
                  <Note>Put your site live, then press the button. Pulse finds the file and checks it for you.</Note>
                  <Button size="sm" onClick={() => handleCheckVerify("well_known")} disabled={busy}>{busy ? "Checking..." : "Check the file"}</Button>
                </Fold>
                <Fold title="Or change a setting where you bought your domain">
                  <Note>Log in there and open the DNS settings. Add a record of type TXT with this name:</Note>
                  <CopyLine text={`_pulse-verify.${hostname}`} />
                  <Note>Paste this code as its value. It can take an hour to work.</Note>
                  <CopyLine text={verification.token} />
                  <Button size="sm" onClick={() => handleCheckVerify("dns_txt")} disabled={busy}>{busy ? "Checking..." : "Check the setting"}</Button>
                </Fold>
              </List>
            </>
          )}
        </Section>
      )}

      {isVerified && !hasConsent && (
        <Section title="Step 2 of 2: give permission" hint={`Confirm you own ${applicationName} (${hostname}) and allow Pulse to check it.`}>
          <Note>
            Pulse visits your site gently (at most 2 requests a second, 300 in total, for up to 2 minutes). It looks for private files anyone can open, admin pages without a login, passwords in your site&apos;s code, weak login settings, links that can be misused and out-of-date software. It only reads. It never changes or deletes anything.
          </Note>
          <Button size="sm" onClick={handleConsent} disabled={busy}>I agree, turn on Deep Scan</Button>
        </Section>
      )}

      {ready && (
        <Section
          className="print:hidden"
          title={findings.length ? "Look again" : "Ready to scan"}
          hint={`It takes up to 2 minutes. You can scan twice a day. Your site is confirmed until ${new Date(verification!.expires_at!).toLocaleDateString([], { dateStyle: "medium" })}.`}
          action={<Button size="sm" onClick={handleRunScan} disabled={busy}>{busy ? "Scanning..." : "Run Deep Scan"}</Button>}
        >
          <CheckField checked={weeklyEnabled} onChange={handleToggleWeekly}>Scan every week by itself</CheckField>
        </Section>
      )}

      {findings.length > 0 ? (
        <Section title="What it found" action={<Button size="sm" variant="ghost" onClick={printReport} className="print:hidden">Print</Button>}>
          <List>
            {findings.map((f) => {
              const x = explainFinding({ ruleId: f.rule_id, category: f.category, source: f.source, severity: f.severity, title: f.title, description: f.description, affectedResource: f.source === "header_check" ? applicationUrl : f.affected_resource, timestamp: f.created_at });
              return (
                <Fold key={f.id} tone={severityTone(f.severity)} title={x.plainTitle} value={severityLabel(f.severity)}>
                  <Point title="What is it?">{x.whatHappened}</Point>
                  <Point title="Why does it matter?">{x.whyItMatters} {x.whatCouldHappen}</Point>
                  <Point title="How to fix it">{x.howToFix}</Point>
                  <div className="flex flex-wrap items-center gap-3"><FixButton fix={{ appName: applicationName, appUrl: applicationUrl, problem: x.plainTitle, meaning: `${x.whatHappened} ${x.whyItMatters}`, where: x.affectedTarget, change: `${x.howToFix}\n${x.developerFix}` }} /></div>
                  <Fold title="Details for your developer">
                    <Point title={x.title}>{x.technicalDetails}</Point>
                    <Point title="Fix">{x.developerFix}</Point>
                    {x.affectedTarget && <Point title="Where">{x.affectedTarget}</Point>}
                  </Fold>
                </Fold>
              );
            })}
          </List>
        </Section>
      ) : (
        ready && scans[0]?.status === "completed" && !scans[0].error_message && <Note tone="ok">The last scan found nothing.</Note>
      )}

      {scans[0]?.error_message && <Note>{scans[0].error_message}</Note>}
      {scans.length > 0 && (
        <List>
          <Fold title="Past scans" value={scans.length}>
            <List>
              {scans.map((s) => (
                <Row key={s.id} title={dateTime(s.started_at)} note={s.status === "completed" ? `${s.findings_count || "No"} ${s.findings_count === 1 ? "issue" : "issues"} found` : undefined} {...(SCAN[s.status] ?? { value: s.status, tone: "off" as const })} />
              ))}
            </List>
          </Fold>
        </List>
      )}
      <Note>Automatic checks find common mistakes. They don&apos;t replace a person testing your site.</Note>
    </Panel>
  );
}
