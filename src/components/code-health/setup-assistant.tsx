"use client";

import * as React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, ChevronDown, ChevronRight, Copy, ExternalLink, Loader2, Sparkles, XCircle } from "lucide-react";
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
  const [copied, setCopied] = React.useState<string | null>(null);
  const [showCode, setShowCode] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [checks, setChecks] = React.useState<VerifyCheck[] | null>(null);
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

  const copy = (id: string, text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(id);
        setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
      },
      () => setCopied(null)
    );
  };

  const runVerify = async () => {
    setVerifying(true);
    setVerifyError(null);
    const res = await verifySetup(applicationId);
    if (res.success) setChecks(res.data);
    else setVerifyError(res.error);
    setVerifying(false);
  };

  if (error) {
    return (
      <Card className="border-border/60">
        <CardContent className="p-4 text-xs text-red-600 dark:text-red-400">Setup assistant unavailable: {error}</CardContent>
      </Card>
    );
  }

  const opts = info ? { key: info.key, pulseOrigin: info.pulseOrigin } : null;
  const steps = opts ? buildSetupSteps(framework, opts) : [];
  const prompt = opts ? buildSetupPrompt(framework, opts) : "";
  const fw = FRAMEWORKS.find((f) => f.id === framework);
  const verifyUrl = info ? info.appOrigin + "/?pulse_verify=1" : "";

  return (
    <Card className="border-primary/30">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          Set up with AI
        </CardTitle>
        <CardDescription className="text-xs">
          Copy one prompt into Claude Code, Cursor or Copilot. It contains the exact code, with your key already in it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!info ? (
          <p className="text-xs text-muted-foreground flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Preparing your setup…
          </p>
        ) : (
          <>
            {/* 1. Framework */}
            <div className="space-y-1.5">
              <label htmlFor="pulse-framework" className="text-xs font-semibold">1. Your framework</label>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  id="pulse-framework"
                  value={framework}
                  onChange={(e) => setFramework(e.target.value as Framework)}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  {FRAMEWORKS.map((f) => (
                    <option key={f.id} value={f.id}>{f.label}</option>
                  ))}
                </select>
                {detected?.framework && (
                  <Badge variant="outline" className="text-[10px]">
                    Detected: {FRAMEWORKS.find((f) => f.id === detected.framework)?.label}
                  </Badge>
                )}
                {detected?.installed && (
                  <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                    Pulse script already on your site
                  </Badge>
                )}
              </div>
              {fw && <p className="text-[11px] text-muted-foreground">{fw.hint}</p>}
            </div>

            {/* 2. Copy prompt */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold">2. Paste this into your AI coding tool</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" className="h-8" onClick={() => copy("prompt", prompt)}>
                  <Copy className="h-3.5 w-3.5 mr-1.5" />
                  {copied === "prompt" ? "Copied!" : "Copy setup prompt"}
                </Button>
                <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setShowCode((s) => !s)}>
                  {showCode ? <ChevronDown className="h-3.5 w-3.5 mr-1" /> : <ChevronRight className="h-3.5 w-3.5 mr-1" />}
                  Or add the code yourself ({steps.length} step{steps.length === 1 ? "" : "s"})
                </Button>
              </div>
              {showCode && (
                <div className="space-y-3 pt-1">
                  {steps.map((s, i) => (
                    <div key={s.title} className="rounded-lg border border-border/60 bg-muted/10 p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold">Step {i + 1}: {s.title}</p>
                          <p className="text-[11px] text-muted-foreground">{s.where}</p>
                        </div>
                        <Button size="sm" variant="outline" className="h-7 text-[11px] shrink-0" onClick={() => copy("step" + i, s.code)}>
                          <Copy className="h-3 w-3 mr-1" />
                          {copied === "step" + i ? "Copied!" : "Copy"}
                        </Button>
                      </div>
                      <pre className="text-[10px] font-mono bg-muted/50 rounded p-3 overflow-x-auto whitespace-pre">{s.code}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 3. Verify */}
            <div className="space-y-2">
              <p className="text-xs font-semibold">3. Put it live, then check it works</p>
              <div className="flex flex-wrap gap-2">
                <a
                  href={verifyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-xs font-medium hover:bg-accent hover:text-accent-foreground"
                >
                  <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                  Open my site (sends a browser test)
                </a>
                <Button size="sm" className="h-8 text-xs" onClick={runVerify} disabled={verifying}>
                  {verifying ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />}
                  {verifying ? "Checking…" : "Verify setup"}
                </Button>
              </div>
              {verifyError && <p className="text-xs text-red-600 dark:text-red-400">{verifyError}</p>}
              {checks && (
                <ul className="space-y-1.5">
                  {checks.map((c) => (
                    <li key={c.id} className="flex items-start gap-2 text-xs">
                      {c.ok ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 text-red-500" />
                      )}
                      <span>
                        <span className="font-medium">{c.label}</span>
                        <span className="text-muted-foreground"> — {c.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-muted-foreground">
                Test events are marked as tests and never send alert emails.
              </p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
