import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyOwner } from "@/lib/alerts/notify-owner";
import { severityCounts } from "@/lib/plain-words";
import type { HeaderCheckFinding } from "@/lib/security/header-checker";
import type { FoundIssue, SaveResult } from "@/lib/security/save-findings";

/** A missing site setting, saved the same way by the normal scan and the Deep Scan so it is one issue, not two. */
export const settingIssue = (f: HeaderCheckFinding): FoundIssue => ({
  key: f.findingKey,
  severity: f.severity,
  row: { category: "security_header", title: f.title, description: f.description, rule_id: f.ruleId, affected_resource: f.actual, remediation: f.remediation },
});

/** Tells the owner, but only when something serious is new. */
export async function tellAboutNewIssues(
  admin: SupabaseClient<any, any, any>,
  app: { id: string; user_id: string; name: string; url: string },
  fresh: SaveResult["fresh"]
): Promise<void> {
  if (!(fresh.critical + fresh.high)) return;
  const n = fresh.critical + fresh.high + fresh.medium + fresh.low;
  await notifyOwner(
    admin,
    {
      user_id: app.user_id,
      application_id: app.id,
      severity: fresh.critical > 0 ? "critical" : "high",
      title: `Security scan found ${n} new ${n === 1 ? "issue" : "issues"} in ${app.name}`,
      description: `${severityCounts(fresh)}. Open Security to see how to fix ${n === 1 ? "it" : "each one"}.`,
      tab: "security",
    },
    app
  );
}
