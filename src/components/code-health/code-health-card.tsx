"use client";

import * as React from "react";
import { getRepoStatus, type RepoStatusRecord } from "@/app/actions/code-health";
import { getOpenErrorCount } from "@/app/actions/errors";
import { timeAgo } from "@/components/bounties/shared";
import { List, Note, Panel, Row, type Tone } from "@/components/shared/panel";

type State = { value: string; tone: Tone };

const RUN: Record<string, State> = {
  success: { value: "Worked", tone: "ok" },
  skipped: { value: "Skipped", tone: "off" },
  failure: { value: "Failed", tone: "bad" },
  cancelled: { value: "Cancelled", tone: "bad" },
  timed_out: { value: "Took too long", tone: "bad" },
};
const DEPLOY: Record<string, State> = {
  success: { value: "Live", tone: "ok" },
  in_progress: { value: "In progress", tone: "warn" },
  pending: { value: "Waiting", tone: "warn" },
  queued: { value: "Waiting", tone: "warn" },
  inactive: { value: "Replaced by a newer one", tone: "off" },
};
const UNKNOWN: State = { value: "Not checked yet", tone: "off" };
const NONE: State = { value: "None yet", tone: "off" };

function look(table: Record<string, State>, value: string | null): State {
  if (!value || value === "none") return NONE;
  return table[value] ?? { value: "Failed", tone: "bad" };
}

/** The Code window: how the last code update went, whether it is live, and whether it has tests. */
export function CodeHealthCard({ applicationId, hasGithubRepo }: { applicationId: string; hasGithubRepo: boolean }) {
  const [data, setData] = React.useState<{ repo: RepoStatusRecord | null; errors: number } | null>(null);

  React.useEffect(() => {
    Promise.all([getRepoStatus(applicationId), getOpenErrorCount(applicationId)]).then(([repo, errors]) =>
      setData({ repo: (repo.success && repo.data) || null, errors })
    );
  }, [applicationId]);

  if (!data) return <Note>Loading...</Note>;
  if (!hasGithubRepo) return <Note>Connect your project on GitHub, and Pulse will show whether each code update worked. It also looks for passwords left in your code.</Note>;

  const { repo, errors } = data;
  const link = (href: string | null | undefined, text: string) =>
    href ? <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">{text}</a> : undefined;

  return (
    <Panel>
      <List>
        <Row title="Last code update" note={link(repo?.last_run_url, "See it on GitHub")} {...(repo ? look(RUN, repo.last_run_conclusion) : UNKNOWN)} />
        <Row title="Put live" note={link(repo?.last_deploy_url, "Open the live version")} {...(repo ? look(DEPLOY, repo.last_deploy_state) : UNKNOWN)} />
        <Row title="Automatic tests" note="Tests catch mistakes before they go live" {...(repo ? (repo.tests_present ? { value: "Found", tone: "ok" as const } : { value: "None found", tone: "warn" as const }) : UNKNOWN)} />
        <Row title="Errors" value={errors ? `${errors} to fix` : "None to fix"} tone={errors ? "bad" : "ok"} />
      </List>
      <Note>
        {repo ? `Checked ${timeAgo(repo.checked_at)}${repo.last_commit_sha ? `, version ${repo.last_commit_sha.slice(0, 7)}` : ""}.` : "Pulse hasn't looked at this project yet. Results appear here after the first check."}
      </Note>
    </Panel>
  );
}
