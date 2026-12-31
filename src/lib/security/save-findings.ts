import type { SupabaseClient } from "@supabase/supabase-js";

type Severity = "critical" | "high" | "medium" | "low";
type Counts = Record<Severity, number>;

export interface FoundIssue {
  /** Same problem, same key, scan after scan */
  key: string;
  severity: Severity;
  row: Record<string, unknown>;
}
export interface SaveResult {
  /** Found now and not ignored by the owner */
  open: Counts;
  /** Of those, the ones that are new or came back */
  fresh: Counts;
  resolved: number;
}

/**
 * Saves what one kind of scan found. A problem that is gone is marked as fixed, but only when the
 * scan really looked at everything (`complete`). Issues the owner ignores stay ignored.
 */
export async function saveFindings(
  admin: SupabaseClient<any, any, any>,
  applicationId: string,
  source: "header_check" | "secret_scan" | "dependency_scan" | "deep_scan",
  found: FoundIssue[],
  opts: { scanId?: string; complete: boolean }
): Promise<SaveResult> {
  const zero = (): Counts => ({ critical: 0, high: 0, medium: 0, low: 0 });
  const result: SaveResult = { open: zero(), fresh: zero(), resolved: 0 };
  const known = new Map<string, { id: string; status: string }>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from("security_findings")
      .select("id, finding_key, status")
      .eq("application_id", applicationId)
      .eq("source", source)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const row of data || []) known.set(row.finding_key, { id: row.id, status: row.status });
    if ((data || []).length < 1000) break;
  }

  const now = new Date().toISOString();
  const scan = opts.scanId ? { scan_id: opts.scanId, scan_id_new: opts.scanId } : {};
  const issues = new Map(found.map((f) => [`${applicationId}:${f.key}`, f]));
  const added: Record<string, unknown>[] = [];
  const updates: { id: string; values: Record<string, unknown> }[] = [];

  for (const [key, issue] of issues) {
    const old = known.get(key);
    if (old?.status === "ignored") continue;
    const isFresh = !old || old.status === "resolved";
    result.open[issue.severity]++;
    if (isFresh) result.fresh[issue.severity]++;
    const values = { ...issue.row, ...scan, severity: issue.severity, status: "open", resolved_at: null, is_new: !old, is_recurring: old?.status === "resolved" };
    if (old) updates.push({ id: old.id, values });
    else added.push({ ...values, application_id: applicationId, source, finding_key: key });
  }

  if (added.length) {
    const { error } = await admin.from("security_findings").insert(added);
    if (error) throw new Error(error.message);
  }
  for (let i = 0; i < updates.length; i += 20) {
    const done = await Promise.all(updates.slice(i, i + 20).map((u) => admin.from("security_findings").update(u.values).eq("id", u.id)));
    const bad = done.find((d) => d.error);
    if (bad?.error) throw new Error(bad.error.message);
  }

  if (opts.complete) {
    const gone = [...known].filter(([key, old]) => old.status === "open" && !issues.has(key)).map(([, old]) => old.id);
    for (let i = 0; i < gone.length; i += 100) {
      const { error } = await admin.from("security_findings").update({ status: "resolved", resolved_at: now, is_new: false }).in("id", gone.slice(i, i + 100));
      if (error) throw new Error(error.message);
    }
    result.resolved = gone.length;
  }
  return result;
}
