// Tests for bounty rules. Run: node scripts/test-bounty-rules.mts
import assert from "node:assert/strict";
import * as R from "../src/lib/bounties/rules.ts";

const OWNER = "owner", FIXER = "fixer", OTHER = "other";
const open = { owner_id: OWNER, status: "open" as const, assigned_claim_id: null };
const pending = { id: "c1", fixer_id: FIXER, status: "pending" as const };

// Claiming
assert.equal(R.canClaim(open, FIXER, false).ok, true);
assert.equal(R.canClaim(open, OWNER, false).ok, false, "owner can't claim own bounty");
assert.equal(R.canClaim(open, FIXER, true).ok, false, "one claim per fixer");
assert.equal(R.canClaim({ ...open, status: "assigned" }, FIXER, false).ok, false, "only open bounties");

// Accepting
assert.equal(R.canAccept(open, pending, OWNER).ok, true);
assert.equal(R.canAccept(open, pending, OTHER).ok, false, "only owner accepts");
assert.equal(R.canAccept({ ...open, status: "assigned" }, pending, OWNER).ok, false, "already assigned");

// Submitting
const assigned = { owner_id: OWNER, status: "assigned" as const, assigned_claim_id: "c1" };
const accepted = { id: "c1", fixer_id: FIXER, status: "accepted" as const };
assert.equal(R.canSubmit(assigned, accepted, FIXER).ok, true);
assert.equal(R.canSubmit(assigned, accepted, OTHER).ok, false, "only the fixer submits");
assert.equal(R.canSubmit(assigned, { ...accepted, id: "c2" }, FIXER).ok, false, "only the assigned claim");
assert.equal(R.canSubmit(open, pending, FIXER).ok, false, "can't submit before being picked");

// Reviewing
const submitted = { owner_id: OWNER, status: "submitted" as const, assigned_claim_id: "c1" };
assert.equal(R.canReview(submitted, OWNER).ok, true);
assert.equal(R.canReview(submitted, FIXER).ok, false, "fixer can't approve own fix");
assert.equal(R.canReview(assigned, OWNER).ok, false, "nothing submitted yet");

// Withdraw / release / cancel
assert.equal(R.canWithdraw(assigned, accepted, FIXER).ok, true);
assert.equal(R.canWithdraw(submitted, { ...accepted, status: "submitted" }, FIXER).ok, false, "can't withdraw after submitting");
assert.equal(R.canRelease(assigned, OWNER).ok, true);
assert.equal(R.canRelease(open, OWNER).ok, false);
assert.equal(R.canCancel(open, OWNER).ok, true);
assert.equal(R.canCancel(submitted, OWNER).ok, false, "review first");
assert.equal(R.canCancel({ ...open, status: "completed" }, OWNER).ok, false);
assert.equal(R.canCancel(open, OTHER).ok, false);

// Validation
const good = { title: "Checkout crashes on Safari", description: "TypeError when paying, only on Safari 17.", rewardAmount: 50, currency: "USD", deadlineDays: 7 };
assert.equal(R.validateBountyInput(good).ok, true);
assert.equal(R.validateBountyInput({ ...good, rewardAmount: 0 }).ok, false);
assert.equal(R.validateBountyInput({ ...good, rewardAmount: 12.5 }).ok, false);
assert.equal(R.validateBountyInput({ ...good, currency: "BTC" }).ok, false);
assert.equal(R.validateBountyInput({ ...good, title: "Bug" }).ok, false);
assert.equal(R.validateClaimInput("I will add a null check in checkout.ts and test it.", "octo-cat").ok, true);
assert.equal(R.validateClaimInput("short").ok, false);
assert.equal(R.validateClaimInput("I will add a null check in checkout.ts and test it.", "bad name!").ok, false);
assert.equal(R.validateSubmission("https://github.com/a/b/pull/1", "").ok, true);
assert.equal(R.validateSubmission("http://github.com/a/b/pull/1", "").ok, false);
assert.equal(R.validateSubmission("javascript:alert(1)", "").ok, false);
assert.equal(R.validateSubmission("not a url", "").ok, false);

console.log("All bounty rule tests passed.");
