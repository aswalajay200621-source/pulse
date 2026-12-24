"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { SiteViewer } from "@/components/shared/site-viewer";
import { Input } from "@/components/ui/input";
import {
  getStatusPageSettings,
  updateStatusPageSettings,
  rotateStatusPageSlug,
  type StatusPageSettings,
} from "@/app/actions/status-page";
import { CheckField, Code, CopyLine, Field, Fold, List, Note, Panel, Section } from "@/components/shared/panel";

interface Props {
  applicationId: string;
  applicationName: string;
}

export function StatusPageTab({ applicationId, applicationName }: Props) {
  const [settings, setSettings] = React.useState<StatusPageSettings | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [enabled, setEnabled] = React.useState(false);
  const [displayTitle, setDisplayTitle] = React.useState(applicationName);
  const [allowIndexing, setAllowIndexing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [rotating, setRotating] = React.useState(false);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    getStatusPageSettings(applicationId).then((res) => {
      if (res.data) {
        setSettings(res.data);
        setEnabled(res.data.is_public);
        setDisplayTitle(res.data.title);
        setAllowIndexing(res.data.allow_indexing);
      }
      setLoading(false);
    });
  }, [applicationId]);

  const handleSave = async () => {
    setSaving(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    const res = await updateStatusPageSettings(applicationId, {
      enabled,
      displayTitle,
      allowIndexing,
    });
    if (res.error) {
      setErrorMsg("We couldn't save your settings. Please try again.");
    } else if (res.data) {
      setSettings(res.data);
      setSuccessMsg("Saved.");
    }
    setSaving(false);
  };

  const [viewing, setViewing] = React.useState(false);

  const handleRotate = async () => {
    if (!confirm("Make a new link? The old link and badge will stop working.")) return;
    setRotating(true);
    setSuccessMsg(null);
    setErrorMsg(null);
    const res = await rotateStatusPageSlug(applicationId);
    if (res.error) {
      setErrorMsg("We couldn't make a new link. Please try again.");
    } else if (res.data) {
      setSettings(res.data);
      setSuccessMsg("New link made. Replace the old one wherever you shared it.");
    }
    setRotating(false);
  };

  if (loading) return <Note>Loading...</Note>;

  const base = window.location.origin;
  const statusUrl = settings ? `${base}/status/${settings.slug}` : "";
  const badgeUrl = settings ? `${base}/badge/${settings.slug}.svg` : "";
  const isPublic = Boolean(settings?.is_public);

  return (
    <Panel>
      {isPublic && (
        <Section title="Your page" hint="Share this link so people can see if your app is working.">
          <CopyLine text={statusUrl}>
            <Button size="sm" onClick={() => setViewing(true)}>See it</Button>
          </CopyLine>
          {viewing && <SiteViewer title="Your status page" url={statusUrl} onClose={() => setViewing(false)} />}
        </Section>
      )}

      <Section title="Settings" hint="The page shows only whether your app works and past outages. It never shows security issues, errors or private addresses.">
        <CheckField checked={enabled} onChange={setEnabled}>Let anyone with the link see this page</CheckField>
        <CheckField checked={allowIndexing} onChange={setAllowIndexing}>Let people find it on Google</CheckField>
        <Field label="Page title">
          <Input value={displayTitle} onChange={(e) => setDisplayTitle(e.target.value)} maxLength={80} placeholder={applicationName} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={handleSave} disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
          {errorMsg && <Note tone="bad">{errorMsg}</Note>}
          {successMsg && <Note tone="ok">{successMsg}</Note>}
        </div>
      </Section>

      {settings && (
        <List>
          {isPublic && (
            <Fold title="Add a status badge" note="A small live label for your website or GitHub">
              <Code title="For your website" code={`<a href="${statusUrl}"><img src="${badgeUrl}" alt="Service Status" /></a>`} />
              <Code title="For GitHub" code={`[![Status](${badgeUrl})](${statusUrl})`} />
            </Fold>
          )}
          <Fold title="Replace the link" note="If you shared it with someone by mistake">
            <Note>The old link and badge will stop working.</Note>
            <Button size="sm" variant="outline" onClick={handleRotate} disabled={rotating}>{rotating ? "Working..." : "Make a new link"}</Button>
          </Fold>
        </List>
      )}
    </Panel>
  );
}
