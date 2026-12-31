"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPublicRateLimit } from "@/lib/public-rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  canAccept,
  canCancel,
  canClaim,
  canRelease,
  canReview,
  canSubmit,
  canWithdraw,
  validateBountyInput,
  validateClaimInput,
  validateSubmission,
  type BountyStatus,
  type ClaimStatus,
} from "@/lib/bounties/rules";
import { createAlert } from "@/lib/alerts/create";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ErrorSnapshot {
  title: string;
  countTotal: number;
  count24h: number;
  firstSeen: string | null;
  lastSeen: string | null;
  route: string | null;
  release: string | null;
  environment: string | null;
  browsers: string[];
  symbolicated: boolean;
  stack: string | null;
  breadcrumbs: { t?: number; type: string; message: string; level?: string }[] | null;
}

export interface BountyRecord {
  id: string;
  owner_id: string;
  application_id: string | null;
  error_group_id: string | null;
  title: string;
  description: string;
  reward_amount: number;
  currency: string;
  framework: string | null;
  deadline_days: number;
  error_snapshot: ErrorSnapshot | null;
  allow_public_credit: boolean;
  status: BountyStatus;
  assigned_claim_id: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface ClaimRecord {
  id: string;
  bounty_id: string;
  fixer_id: string;
  plan: string;
  github_username: string | null;
  status: ClaimStatus;
  submission_url: string | null;
  submission_notes: string | null;
  owner_note: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface ClaimView extends ClaimRecord {
  fixerName: string;
}

export interface BountyDetail {
  bounty: BountyRecord;
  role: "owner" | "fixer" | "visitor";
  claims: ClaimView[];
  myClaim: ClaimRecord | null;
  /** Shown only between the owner and the picked fixer, so they can arrange payment */
  contactEmail: string | null;
}

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const BOUNTY_COLS =
  "id, owner_id, application_id, error_group_id, title, description, reward_amount, currency, framework, deadline_days, error_snapshot, allow_public_credit, status, assigned_claim_id, created_at, updated_at, completed_at";
const CLAIM_COLS =
  "id, bounty_id, fixer_id, plan, github_username, status, submission_url, submission_notes, owner_note, submitted_at, decided_at, created_at";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function requireUser() {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return { supabase, user };
}

async function loadBounty(id: string): Promise<BountyRecord | null> {
  const { data } = await createAdminClient().from("bounties").select(BOUNTY_COLS).eq("id", id).maybeSingle();
  return (data as BountyRecord | null) ?? null;
}

async function loadClaim(id: string): Promise<ClaimRecord | null> {
  const { data } = await createAdminClient().from("bounty_claims").select(CLAIM_COLS).eq("id", id).maybeSingle();
  return (data as ClaimRecord | null) ?? null;
}

/**
 * Update a bounty only if it is still in the expected status (guards against two
 * people acting at the same moment). Returns false if someone else got there first.
 */
async function moveBounty(id: string, from: BountyStatus, patch: Record<string, unknown>): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("bounties")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", from)
    .select("id");
  return (data?.length ?? 0) === 1;
}

async function moveClaim(id: string, from: ClaimStatus[], patch: Record<string, unknown>): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("bounty_claims")
    .update(patch)
    .eq("id", id)
    .in("status", from)
    .select("id");
  return (data?.length ?? 0) === 1;
}

/** In-app alert for the owner (alerts need an application). Never throws. */
async function alertOwner(b: BountyRecord, title: string, description: string) {
  if (!b.application_id) return;
  try {
    await createAlert(createAdminClient(), {
      user_id: b.owner_id,
      application_id: b.application_id,
      severity: "low",
      title,
      description,
    });
  } catch {
    // best effort
  }
}

function refresh(id?: string) {
  revalidatePath("/dashboard/bounties");
  if (id) revalidatePath(`/dashboard/bounties/${id}`);
}

/** Bounties one person can have running at once. Everyone sees the list, so nobody may fill it. */
const MAX_RUNNING = 20;
const STALE = "Someone else changed this bounty at the same time. Refresh and try again.";

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function listOpenBounties(): Promise<Result<BountyRecord[]>> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const { data, error } = await auth.supabase
    .from("bounties")
    .select(BOUNTY_COLS)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return { success: false, error: "We couldn't load the bounties. Please try again." };
  return { success: true, data: (data || []) as BountyRecord[] };
}

export async function listMyBounties(): Promise<Result<BountyRecord[]>> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const { data, error } = await auth.supabase
    .from("bounties")
    .select(BOUNTY_COLS)
    .eq("owner_id", auth.user.id)
    .order("created_at", { ascending: false });
  if (error) return { success: false, error: "Could not load your bounties." };
  return { success: true, data: (data || []) as BountyRecord[] };
}

export async function listMyClaims(): Promise<Result<{ claim: ClaimRecord; bounty: BountyRecord }[]>> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const { data: claims, error } = await auth.supabase
    .from("bounty_claims")
    .select(CLAIM_COLS)
    .eq("fixer_id", auth.user.id)
    .order("created_at", { ascending: false });
  if (error) return { success: false, error: "Could not load your claims." };
  const list = (claims || []) as ClaimRecord[];
  if (list.length === 0) return { success: true, data: [] };
  const { data: bounties } = await auth.supabase
    .from("bounties")
    .select(BOUNTY_COLS)
    .in("id", list.map((c) => c.bounty_id));
  const byId = new Map(((bounties || []) as BountyRecord[]).map((b) => [b.id, b]));
  return {
    success: true,
    data: list.filter((c) => byId.has(c.bounty_id)).map((c) => ({ claim: c, bounty: byId.get(c.bounty_id)! })),
  };
}

export async function getBounty(id: string): Promise<Result<BountyDetail>> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };

  // RLS decides visibility (cancelled bounties: owner only)
  const { data: bRow } = await auth.supabase.from("bounties").select(BOUNTY_COLS).eq("id", id).maybeSingle();
  if (!bRow) return { success: false, error: "Bounty not found." };
  const bounty = bRow as BountyRecord;

  // RLS: owner sees all claims, a fixer sees only their own
  const { data: cRows } = await auth.supabase
    .from("bounty_claims")
    .select(CLAIM_COLS)
    .eq("bounty_id", id)
    .order("created_at", { ascending: true });
  const claims = (cRows || []) as ClaimRecord[];

  const isOwner = bounty.owner_id === auth.user.id;
  const myClaim = claims.find((c) => c.fixer_id === auth.user.id) ?? null;
  const role: BountyDetail["role"] = isOwner ? "owner" : myClaim ? "fixer" : "visitor";

  const admin = createAdminClient();

  // Display names for the owner's claim list (never emails)
  const names = new Map<string, string>();
  if (isOwner && claims.length > 0) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, full_name")
      .in("id", claims.map((c) => c.fixer_id));
    for (const p of (profiles || []) as { id: string; full_name: string | null }[]) {
      if (p.full_name && p.full_name.trim()) names.set(p.id, p.full_name.trim().slice(0, 60));
    }
  }

  // Contact email: only between the owner and the picked fixer
  let contactEmail: string | null = null;
  const assigned = claims.find((c) => c.id === bounty.assigned_claim_id);
  const pickedStatuses: ClaimStatus[] = ["accepted", "submitted", "approved"];
  if (assigned && pickedStatuses.includes(assigned.status)) {
    const otherId = isOwner ? assigned.fixer_id : assigned.fixer_id === auth.user.id ? bounty.owner_id : null;
    if (otherId) {
      const { data } = await admin.auth.admin.getUserById(otherId);
      contactEmail = data?.user?.email ?? null;
    }
  }

  return {
    success: true,
    data: {
      bounty,
      role,
      myClaim,
      contactEmail,
      claims: claims.map((c) => ({ ...c, fixerName: names.get(c.fixer_id) || "Fixer " + c.fixer_id.slice(0, 6) })),
    },
  };
}

/** Prefill for "Post bounty" from an error group the user owns. */
export async function getErrorGroupForBounty(
  groupId: string
): Promise<Result<{ applicationId: string; title: string; snapshot: ErrorSnapshot }>> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const built = await buildSnapshot(auth.supabase, auth.user.id, groupId);
  if (!built) return { success: false, error: "Error not found." };
  return { success: true, data: built };
}

async function buildSnapshot(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  groupId: string
): Promise<{ applicationId: string; title: string; snapshot: ErrorSnapshot } | null> {
  const { data: group } = await supabase
    .from("error_groups")
    .select("id, application_id, title, count_total, count_24h, first_seen, last_seen, last_route")
    .eq("id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!group) return null;

  const { data: events } = await supabase
    .from("error_events")
    .select("stack_excerpt, breadcrumbs, user_agent_family, release, environment, symbolicated, occurred_at")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .order("occurred_at", { ascending: false })
    .limit(20);
  const list = (events || []) as Array<{
    stack_excerpt: string | null;
    breadcrumbs: ErrorSnapshot["breadcrumbs"];
    user_agent_family: string | null;
    release: string | null;
    environment: string | null;
    symbolicated: boolean | null;
  }>;
  const latest = list[0];

  // The stored count_24h only changes when a new error arrives, so it never goes down.
  // Count the real last-24h events instead (0 if the group wasn't seen in the last day).
  const dayAgoMs = Date.now() - 24 * 60 * 60 * 1000;
  let count24h = 0;
  if (group.last_seen && new Date(group.last_seen).getTime() >= dayAgoMs) {
    const { count } = await supabase
      .from("error_events")
      .select("id", { count: "exact", head: true })
      .eq("group_id", groupId)
      .eq("user_id", userId)
      .gte("occurred_at", new Date(dayAgoMs).toISOString());
    count24h = count ?? group.count_24h ?? 0;
  }
  const browsers = Array.from(new Set(list.map((e) => e.user_agent_family).filter((v): v is string => !!v))).slice(0, 6);

  return {
    applicationId: group.application_id,
    title: group.title,
    snapshot: {
      title: group.title,
      countTotal: group.count_total ?? 0,
      count24h,
      firstSeen: group.first_seen ?? null,
      lastSeen: group.last_seen ?? null,
      route: group.last_route ?? null,
      release: latest?.release ?? null,
      environment: latest?.environment ?? null,
      browsers,
      symbolicated: Boolean(latest?.symbolicated),
      stack: latest?.stack_excerpt ?? null,
      breadcrumbs: Array.isArray(latest?.breadcrumbs) ? latest!.breadcrumbs : null,
    },
  };
}

// ---------------------------------------------------------------------------
// Owner actions
// ---------------------------------------------------------------------------

export async function createBounty(input: {
  title: string;
  description: string;
  rewardAmount: number;
  currency: string;
  deadlineDays: number;
  framework?: string;
  errorGroupId?: string | null;
  applicationId?: string | null;
  includeStack?: boolean;
  includeBreadcrumbs?: boolean;
  allowPublicCredit?: boolean;
}): Promise<Result<{ id: string }>> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const v = validateBountyInput(input);
  if (!v.ok) return { success: false, error: v.error };

  let applicationId: string | null = null;
  let snapshot: ErrorSnapshot | null = null;

  if (input.errorGroupId) {
    const built = await buildSnapshot(auth.supabase, auth.user.id, input.errorGroupId);
    if (!built) return { success: false, error: "Error not found." };
    applicationId = built.applicationId;
    snapshot = built.snapshot;
    if (!input.includeStack) snapshot.stack = null;
    if (!input.includeBreadcrumbs) snapshot.breadcrumbs = null;
  } else if (input.applicationId) {
    const { data: app } = await auth.supabase
      .from("applications")
      .select("id")
      .eq("id", input.applicationId)
      .eq("user_id", auth.user.id)
      .maybeSingle();
    if (!app) return { success: false, error: "Application not found." };
    applicationId = app.id;
  }

  const { count: running, error: countError } = await createAdminClient()
    .from("bounties")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", auth.user.id)
    .in("status", ["open", "assigned", "submitted"]);
  if (countError) return { success: false, error: "We couldn't post the bounty. Please try again." };
  if ((running ?? 0) >= MAX_RUNNING) {
    return { success: false, error: `You can have ${MAX_RUNNING} bounties running at once. Finish or cancel one first.` };
  }
  if (!(await checkPublicRateLimit("bounty", auth.user.id, 5, 60 * 60_000))) {
    return { success: false, error: "You posted a lot of bounties. Please try again in an hour." };
  }

  const { data, error } = await createAdminClient()
    .from("bounties")
    .insert({
      owner_id: auth.user.id,
      application_id: applicationId,
      error_group_id: input.errorGroupId || null,
      title: input.title.trim(),
      description: input.description.trim(),
      reward_amount: input.rewardAmount,
      currency: input.currency,
      deadline_days: input.deadlineDays,
      framework: input.framework?.trim() || null,
      error_snapshot: snapshot,
      allow_public_credit: Boolean(input.allowPublicCredit),
    })
    .select("id")
    .single();
  if (error || !data) return { success: false, error: "We couldn't post the bounty. Please try again." };
  refresh(data.id);
  return { success: true, data: { id: data.id } };
}

export async function acceptClaim(claimId: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const claim = await loadClaim(claimId);
  if (!claim) return { success: false, error: "Claim not found." };
  const bounty = await loadBounty(claim.bounty_id);
  if (!bounty) return { success: false, error: "Bounty not found." };
  const r = canAccept(bounty, claim, auth.user.id);
  if (!r.ok) return { success: false, error: r.error };

  const now = new Date().toISOString();
  if (!(await moveBounty(bounty.id, "open", { status: "assigned", assigned_claim_id: claim.id }))) {
    return { success: false, error: STALE };
  }
  if (!(await moveClaim(claim.id, ["pending"], { status: "accepted", decided_at: now }))) {
    // Claim was withdrawn in the meantime: put the bounty back
    await moveBounty(bounty.id, "assigned", { status: "open", assigned_claim_id: null });
    return { success: false, error: "That fixer just withdrew. Pick someone else." };
  }
  await createAdminClient()
    .from("bounty_claims")
    .update({ status: "not_selected", decided_at: now })
    .eq("bounty_id", bounty.id)
    .eq("status", "pending");
  refresh(bounty.id);
  return { success: true, data: undefined };
}

export async function approveFix(bountyId: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const bounty = await loadBounty(bountyId);
  if (!bounty) return { success: false, error: "Bounty not found." };
  const r = canReview(bounty, auth.user.id);
  if (!r.ok) return { success: false, error: r.error };

  const now = new Date().toISOString();
  if (!(await moveBounty(bounty.id, "submitted", { status: "completed", completed_at: now }))) {
    return { success: false, error: STALE };
  }
  await moveClaim(bounty.assigned_claim_id!, ["submitted"], { status: "approved", decided_at: now });
  refresh(bounty.id);
  return { success: true, data: undefined };
}

export async function requestChanges(bountyId: string, note: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const n = (note || "").trim();
  if (n.length < 5 || n.length > 2000) return { success: false, error: "Tell the fixer what to change (5 to 2000 characters)." };
  const bounty = await loadBounty(bountyId);
  if (!bounty) return { success: false, error: "Bounty not found." };
  const r = canReview(bounty, auth.user.id);
  if (!r.ok) return { success: false, error: r.error };

  if (!(await moveBounty(bounty.id, "submitted", { status: "assigned" }))) return { success: false, error: STALE };
  await moveClaim(bounty.assigned_claim_id!, ["submitted"], { status: "accepted", owner_note: n });
  refresh(bounty.id);
  return { success: true, data: undefined };
}

/** Owner drops the current fixer and reopens the bounty for the other claims. */
export async function releaseFixer(bountyId: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const bounty = await loadBounty(bountyId);
  if (!bounty) return { success: false, error: "Bounty not found." };
  const r = canRelease(bounty, auth.user.id);
  if (!r.ok) return { success: false, error: r.error };

  const now = new Date().toISOString();
  if (!(await moveBounty(bounty.id, bounty.status, { status: "open", assigned_claim_id: null }))) {
    return { success: false, error: STALE };
  }
  await moveClaim(bounty.assigned_claim_id!, ["accepted", "submitted"], { status: "released", decided_at: now });
  // Earlier claims become pickable again
  await createAdminClient()
    .from("bounty_claims")
    .update({ status: "pending", decided_at: null })
    .eq("bounty_id", bounty.id)
    .eq("status", "not_selected");
  refresh(bounty.id);
  return { success: true, data: undefined };
}

export async function cancelBounty(bountyId: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const bounty = await loadBounty(bountyId);
  if (!bounty) return { success: false, error: "Bounty not found." };
  const r = canCancel(bounty, auth.user.id);
  if (!r.ok) return { success: false, error: r.error };

  if (!(await moveBounty(bounty.id, bounty.status, { status: "cancelled" }))) return { success: false, error: STALE };
  await createAdminClient()
    .from("bounty_claims")
    .update({ status: "not_selected", decided_at: new Date().toISOString() })
    .eq("bounty_id", bounty.id)
    .in("status", ["pending", "accepted"]);
  refresh(bounty.id);
  return { success: true, data: undefined };
}

// ---------------------------------------------------------------------------
// Fixer actions
// ---------------------------------------------------------------------------

export async function claimBounty(bountyId: string, plan: string, githubUsername?: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const v = validateClaimInput(plan, githubUsername);
  if (!v.ok) return { success: false, error: v.error };
  const bounty = await loadBounty(bountyId);
  if (!bounty) return { success: false, error: "Bounty not found." };

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("bounty_claims")
    .select("id")
    .eq("bounty_id", bountyId)
    .eq("fixer_id", auth.user.id)
    .maybeSingle();
  const r = canClaim(bounty, auth.user.id, Boolean(existing));
  if (!r.ok) return { success: false, error: r.error };

  const { error } = await admin.from("bounty_claims").insert({
    bounty_id: bountyId,
    fixer_id: auth.user.id,
    plan: plan.trim(),
    github_username: githubUsername?.trim() || null,
  });
  if (error) return { success: false, error: "Could not save your claim. You may have claimed it already." };
  await alertOwner(bounty, "New claim on your bounty", `Someone wants to fix "${bounty.title}". Review their plan in Bounties.`);
  refresh(bountyId);
  return { success: true, data: undefined };
}

export async function withdrawClaim(claimId: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const claim = await loadClaim(claimId);
  if (!claim) return { success: false, error: "Claim not found." };
  const bounty = await loadBounty(claim.bounty_id);
  if (!bounty) return { success: false, error: "Bounty not found." };
  const r = canWithdraw(bounty, claim, auth.user.id);
  if (!r.ok) return { success: false, error: r.error };

  if (!(await moveClaim(claim.id, ["pending", "accepted"], { status: "withdrawn", decided_at: new Date().toISOString() }))) {
    return { success: false, error: STALE };
  }
  if (bounty.assigned_claim_id === claim.id) {
    await moveBounty(bounty.id, "assigned", { status: "open", assigned_claim_id: null });
    await createAdminClient()
      .from("bounty_claims")
      .update({ status: "pending", decided_at: null })
      .eq("bounty_id", bounty.id)
      .eq("status", "not_selected");
    await alertOwner(bounty, "Fixer withdrew", `The fixer for "${bounty.title}" withdrew. The bounty is open again.`);
  }
  refresh(bounty.id);
  return { success: true, data: undefined };
}

export async function submitFix(claimId: string, url: string, notes: string): Promise<Result> {
  const auth = await requireUser();
  if (!auth) return { success: false, error: "Please sign in." };
  const v = validateSubmission(url, notes);
  if (!v.ok) return { success: false, error: v.error };
  const claim = await loadClaim(claimId);
  if (!claim) return { success: false, error: "Claim not found." };
  const bounty = await loadBounty(claim.bounty_id);
  if (!bounty) return { success: false, error: "Bounty not found." };
  const r = canSubmit(bounty, claim, auth.user.id);
  if (!r.ok) return { success: false, error: r.error };

  const now = new Date().toISOString();
  if (!(await moveBounty(bounty.id, "assigned", { status: "submitted" }))) return { success: false, error: STALE };
  const saved = await moveClaim(claim.id, ["accepted"], {
    status: "submitted",
    submission_url: url.trim(),
    submission_notes: (notes || "").trim() || null,
    submitted_at: now,
  });
  if (!saved) {
    await moveBounty(bounty.id, "submitted", { status: "assigned" });
    return { success: false, error: STALE };
  }
  await alertOwner(bounty, "A fix was submitted", `A fix for "${bounty.title}" is ready for your review in Bounties.`);
  refresh(bounty.id);
  return { success: true, data: undefined };
}
