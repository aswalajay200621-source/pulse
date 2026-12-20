/**
 * Bounty rules: who may do what, and in which state. Pure functions, no I/O,
 * so they can be tested on their own and every server action uses the same rules.
 */

export type BountyStatus = "open" | "assigned" | "submitted" | "completed" | "cancelled";
export type ClaimStatus = "pending" | "accepted" | "not_selected" | "withdrawn" | "submitted" | "approved" | "released";

export interface BountyLike {
  owner_id: string;
  status: BountyStatus;
  assigned_claim_id: string | null;
}

export interface ClaimLike {
  id: string;
  fixer_id: string;
  status: ClaimStatus;
}

export type Rule = { ok: true } | { ok: false; error: string };
const ok: Rule = { ok: true };
const no = (error: string): Rule => ({ ok: false, error });

export const CURRENCIES = ["USD", "EUR", "GBP", "INR"] as const;
export type Currency = (typeof CURRENCIES)[number];

export function canClaim(b: BountyLike, userId: string, hasExistingClaim: boolean): Rule {
  if (b.owner_id === userId) return no("You can't claim your own bounty.");
  if (b.status !== "open") return no("This bounty is not open for claims.");
  if (hasExistingClaim) return no("You have already claimed this bounty.");
  return ok;
}

export function canAccept(b: BountyLike, c: ClaimLike, userId: string): Rule {
  if (b.owner_id !== userId) return no("Only the owner can pick a fixer.");
  if (b.status !== "open") return no("A fixer has already been picked.");
  if (c.status !== "pending") return no("This claim can't be accepted.");
  return ok;
}

export function canWithdraw(b: BountyLike, c: ClaimLike, userId: string): Rule {
  if (c.fixer_id !== userId) return no("Only the fixer can withdraw this claim.");
  if (c.status !== "pending" && c.status !== "accepted") return no("This claim can no longer be withdrawn.");
  if (b.status === "completed" || b.status === "cancelled") return no("This bounty is closed.");
  return ok;
}

export function canSubmit(b: BountyLike, c: ClaimLike, userId: string): Rule {
  if (c.fixer_id !== userId) return no("Only the assigned fixer can submit a fix.");
  if (b.assigned_claim_id !== c.id || c.status !== "accepted" || b.status !== "assigned") {
    return no("You can submit only after the owner picks you, and only once per review.");
  }
  return ok;
}

export function canReview(b: BountyLike, userId: string): Rule {
  if (b.owner_id !== userId) return no("Only the owner can review the fix.");
  if (b.status !== "submitted" || !b.assigned_claim_id) return no("There is no fix waiting for review.");
  return ok;
}

export function canRelease(b: BountyLike, userId: string): Rule {
  if (b.owner_id !== userId) return no("Only the owner can change the fixer.");
  if ((b.status !== "assigned" && b.status !== "submitted") || !b.assigned_claim_id) return no("No fixer is assigned.");
  return ok;
}

export function canCancel(b: BountyLike, userId: string): Rule {
  if (b.owner_id !== userId) return no("Only the owner can cancel this bounty.");
  if (b.status !== "open" && b.status !== "assigned") {
    return no(b.status === "submitted" ? "Review the submitted fix first (approve, or change fixer)." : "This bounty is already closed.");
  }
  return ok;
}

// ---- Input validation (same limits as the database) ----

export interface BountyInput {
  title: string;
  description: string;
  rewardAmount: number;
  currency: string;
  deadlineDays: number;
  framework?: string;
}

export function validateBountyInput(i: BountyInput): Rule {
  const title = (i.title || "").trim();
  const description = (i.description || "").trim();
  if (title.length < 5 || title.length > 150) return no("Title must be 5 to 150 characters.");
  if (description.length < 20 || description.length > 5000) return no("Description must be 20 to 5000 characters.");
  if (!Number.isInteger(i.rewardAmount) || i.rewardAmount < 1 || i.rewardAmount > 100000) {
    return no("Reward must be a whole number from 1 to 100,000.");
  }
  if (!(CURRENCIES as readonly string[]).includes(i.currency)) return no("Choose a supported currency.");
  if (!Number.isInteger(i.deadlineDays) || i.deadlineDays < 1 || i.deadlineDays > 60) return no("Deadline must be 1 to 60 days.");
  if (i.framework && i.framework.trim().length > 40) return no("Framework must be 40 characters or fewer.");
  return ok;
}

export function validateClaimInput(plan: string, githubUsername?: string): Rule {
  const p = (plan || "").trim();
  if (p.length < 20 || p.length > 3000) return no("Your plan must be 20 to 3000 characters.");
  const g = (githubUsername || "").trim();
  if (g && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(g)) return no("That doesn't look like a GitHub username.");
  return ok;
}

export function validateSubmission(url: string, notes: string): Rule {
  const u = (url || "").trim();
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return no("Enter a full link to your fix (a pull request, commit or gist).");
  }
  if (parsed.protocol !== "https:") return no("The link must start with https://");
  if ((notes || "").length > 5000) return no("Notes must be 5000 characters or fewer.");
  return ok;
}
