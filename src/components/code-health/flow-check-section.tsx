"use client";

import { describeStatusCode } from "@/lib/plain-words";
import * as React from "react";
import Link from "next/link";
import {
  getFlowChecks,
  createFlowCheck,
  replaceFlowCheckPassword,
  deleteFlowCheckCredentials,
  deleteFlowCheck,
  type FlowCheckPublic,
} from "@/app/actions/flow-checks";
import { Button } from "@/components/ui/button";
import { FixButton } from "@/components/shared/fix-button";
import { Input } from "@/components/ui/input";
import { CheckField, Field, Fold, List, Note, Panel, Row, SELECT, Section, dateTime } from "@/components/shared/panel";

interface FlowCheckSectionProps {
  app: { name: string; url: string };
  applicationId: string;
  domainVerified: boolean;
  onChanged?: () => void;
}

export function FlowCheckSection({
  app,
  applicationId,
  domainVerified,
  onChanged,
}: FlowCheckSectionProps) {
  const [checks, setChecks] = React.useState<FlowCheckPublic[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [formKey, setFormKey] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  // Form fields
  const [name, setName] = React.useState("Login Check");
  const [loginUrl, setLoginUrl] = React.useState("");
  const [contentType, setContentType] = React.useState<"json" | "form">("json");
  const [emailField, setEmailField] = React.useState("email");
  const [passwordField, setPasswordField] = React.useState("password");
  const [testEmail, setTestEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [expectedStatus, setExpectedStatus] = React.useState("200");
  const [expectedText, setExpectedText] = React.useState("");
  const [confirmThrowaway, setConfirmThrowaway] = React.useState(false);
  const [confirmAuthorize, setConfirmAuthorize] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    const res = await getFlowChecks(applicationId);
    if (res.data) setChecks(res.data);
    setLoading(false);
  }, [applicationId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await createFlowCheck({
      applicationId,
      name,
      loginUrl,
      contentType,
      emailField,
      passwordField,
      testEmail,
      password,
      expectedStatus: Number(expectedStatus) || 200,
      expectedText: expectedText || undefined,
      confirmThrowaway,
      confirmAuthorize,
    });
    setSubmitting(false);

    if (!res.success) {
      setError(res.error || "The login check wasn't saved. Try again.");
      return;
    }

    setPassword("");
    setFormKey((k) => k + 1); // closes the form
    await load();
    onChanged?.();
  };

  const handleReplacePassword = async (id: string) => {
    const newPwd = window.prompt("New password for the test account:");
    if (!newPwd) return;
    await replaceFlowCheckPassword(id, newPwd);
    await load();
    onChanged?.();
  };

  const handleDeleteCredentials = async (id: string) => {
    if (!confirm("Remove the saved test login? The check stops until you add a new password.")) return;
    await deleteFlowCheckCredentials(id);
    await load();
    onChanged?.();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this login check?")) return;
    await deleteFlowCheck(id);
    await load();
    onChanged?.();
  };

  if (!domainVerified) {
    return (
      <Section title="First, prove the site is yours" hint="Pulse only tries to log in to sites you own. It takes a few minutes, and you do it in Deep Scan.">
        <Link href={`/dashboard/applications/${applicationId}?tab=deep-scan`} className="inline-flex h-8 items-center rounded-md border border-border px-3 text-[13px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Open Deep Scan
        </Link>
      </Section>
    );
  }
  if (loading && !checks.length) return <Note>Loading...</Note>;

  return (
    <Panel>
      {error && <Note tone="bad">{error}</Note>}
      <List>
        {checks.map((c) => {
          const last = c.recent_results[0];
          return (
            <Fold key={c.id} tone={!last ? "off" : last.ok ? "ok" : "bad"} title={c.name} note={last ? `Last tested ${dateTime(last.checked_at)}` : "The first test runs soon"} value={!last ? "Waiting" : last.ok ? "Working" : "Not working"}>
              <Note>Signs in as {c.test_email} at <span className="break-all">{c.login_url}</span></Note>
              {last && !last.ok && (
                <div className="flex flex-wrap items-center gap-3">
                  <FixButton
                    fix={{
                      appName: app.name,
                      appUrl: app.url,
                      problem: "Signing in with the test account fails",
                      where: c.login_url,
                      meaning: "Either the login itself is broken, or the test account's password changed, or the login page moved.",
                      evidence: [{ label: "Answer", text: last.status_code ? describeStatusCode(last.status_code) : "No answer" }],
                    }}
                  />
                </div>
              )}
              {c.recent_results.length > 0 && (
                <List>
                  {c.recent_results.map((r) => (
                    <Row key={r.id} tone={r.ok ? "ok" : "bad"} title={r.ok ? "Login worked" : r.status_code ? describeStatusCode(r.status_code) : "No answer"} note={dateTime(r.checked_at)} value={`${(r.duration_ms / 1000).toFixed(1)} s`} valueTone="off" />
                  ))}
                </List>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => handleReplacePassword(c.id)}>Change password</Button>
                {c.has_password && <Button size="sm" variant="outline" onClick={() => handleDeleteCredentials(c.id)}>Remove test login</Button>}
                <Button size="sm" variant="ghost" className="text-rose-600 hover:text-rose-600 dark:text-rose-400 dark:hover:text-rose-400" onClick={() => handleDelete(c.id)}>Delete</Button>
              </div>
            </Fold>
          );
        })}

        {checks.length < 2 && (
          <Fold key={formKey} title="Add a login check" note="Pulse signs in with a test account and tells you if it stops working" defaultOpen={checks.length === 0}>
            <form onSubmit={handleCreate} className="space-y-5">
              <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
              <Field label="Address the login form sends to" hint="Ask your developer if you're not sure.">
                <Input value={loginUrl} onChange={(e) => setLoginUrl(e.target.value)} placeholder="https://yourapp.com/api/login" required />
              </Field>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Test account email"><Input value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="test@example.com" required /></Field>
                <Field label="Test account password"><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
              </div>
              <Fold title="More options" note="For your developer">
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="How the login is sent">
                    <select value={contentType} onChange={(e) => setContentType(e.target.value as "json" | "form")} className={SELECT}>
                      <option value="json">As data (JSON)</option>
                      <option value="form">As a classic web form</option>
                    </select>
                  </Field>
                  <Field label="Code when login works"><Input type="number" value={expectedStatus} onChange={(e) => setExpectedStatus(e.target.value)} /></Field>
                  <Field label="Name of the email field"><Input value={emailField} onChange={(e) => setEmailField(e.target.value)} /></Field>
                  <Field label="Name of the password field"><Input value={passwordField} onChange={(e) => setPasswordField(e.target.value)} /></Field>
                </div>
                <Field label="Text the answer must contain (optional)"><Input value={expectedText} onChange={(e) => setExpectedText(e.target.value)} maxLength={100} /></Field>
              </Fold>
              <div className="space-y-3">
                <CheckField checked={confirmThrowaway} onChange={setConfirmThrowaway}>This is a test account with no real data and no admin rights</CheckField>
                <CheckField checked={confirmAuthorize} onChange={setConfirmAuthorize}>Pulse may send this login to my app about every 30 minutes</CheckField>
              </div>
              <Button type="submit" size="sm" disabled={submitting}>{submitting ? "Saving..." : "Save login check"}</Button>
            </form>
          </Fold>
        )}
      </List>
    </Panel>
  );
}
