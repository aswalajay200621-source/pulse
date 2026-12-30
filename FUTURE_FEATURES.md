# Future Features

Planned features for PULSE after launch. Build order depends on user feedback. _Updated 2026-12-28._

**Suggested next (small, useful for people who don't code):** the "Report a bug" button, then "Delete my account".

## 1. Easier setup (goal: simpler than Sentry)
- [x] **Key already filled in** – create the `pk_` key when an app is added and show a ready-to-copy snippet with it inside. *(Done: Setup on the app page.)*
- [x] **"Set up with AI" button** – copies a ready prompt (with the key) for Claude Code / Cursor / Copilot. *(Done: Setup, scheduled jobs and Deep Scan.)*
- [ ] **One-click GitHub setup** – PULSE opens a pull request that adds the SDK, server error hook, `/api/health` route and source map upload. User just merges.
- [ ] **Vercel integration** – "Add to Vercel" writes the `pk_` / `pu_` keys into Vercel env vars automatically.
- [ ] **npm package** (`@<scope>/sdk`) – `npm install` instead of downloading files; includes a `withPulse()` wrapper for `next.config` that uploads source maps during the build.
- [ ] **Server errors with zero code** – Vercel Log Drains (check which Vercel plans support it).
- [ ] **Auto-fetch public source maps** (opt-in) – no upload step needed.
- [x] **First security scan by itself** when an app is set up. *(Done.)*
- [ ] **Status page on by default** – still has to be turned on by hand.

## 2. Error tracking extras (Phase 1)
- [ ] **User info on errors** – `Pulse.setUser({ id, email })` to see which user hit the error.
- [ ] **Feedback widget** – a "Report a bug" button for end users.
- [x] **Page speed** – page load time and Core Web Vitals (LCP, INP, CLS, FCP, TTFB) per page. *(Done: browser SDK v1.1, Performance tab.)*
- [x] **Error story** – what the visitor did just before, in plain sentences. *(Done: `src/lib/errors/story.ts`.)*

## 3. Performance (Phase 2)
- [x] **API timing (browser side)** – how long each fetch/XHR call takes, slowest list. *(Done.)*
- [ ] **Server & database timing** – timings measured inside the server (needs server SDK hooks per framework).
- [ ] **Tracing** – follow one request from browser → server → database.
- [x] **Performance tab** in the dashboard. *(Done: per-app tab, 24h/7d/30d.)*
- [ ] **Performance for single-page app navigations** – today only the first page load is measured, not in-app route changes.
- [x] **Slow-page alerts** – one alert when the site or a page gets slow, one when it's fast again. *(Done: `src/lib/monitoring/slow.ts`.)*

## 4. Heavy features (Phase 3)
- [ ] **Session replay** – record only when an error happens (to save storage).
- [ ] **Profiling** – find slow functions.
- [x] **Python SDK** – `pulse_sdk.py` (Django / Flask / FastAPI, threads, uncaught errors), in "Set up with AI". *(Done.)*
- [x] **PHP SDK**. *(Done.)*
- [ ] **More languages** – Go, Ruby, Java (same small-client approach).

## 5. Alerts & teams
- [x] **Slack, Discord, Microsoft Teams and Google Chat alerts**. *(Done. Teams and Google Chat never tested with a real message.)*
- [x] **Notifications on phones and computers**. *(Done, tested on a phone.)*
- [ ] **Telegram alerts** – built but hidden until `TELEGRAM_BOT_TOKEN` is set in Vercel.
- [ ] **Invite people to a team**.
- [ ] **Webhooks & escalation emails** – columns exist (migration 19); delivery not wired.
- [ ] **Assign errors to teammates**; Jira / Linear links.

## 6. Monitoring extras
- [x] **Flow Checks UI** – multi-step user journey checks (route + migration 15 exist). *(Done: Login check on the app page. Multi-step journeys are not built.)*
- [x] **Maintenance Windows UI** – schedule planned downtime (table in migration 18 exists). *(Done: Maintenance on the app page.)*
- [x] **Checks every 5 minutes**. *(Done: `supabase/timer.sql`.)*
- [x] **Scheduled jobs report failures and how long they took**. *(Done: migration 32.)*
- [ ] **Multi-region checks** – today a second country is only asked when a site looks down; `check_region` column exists (migration 18).
- [x] ~~Move public rate limit to Upstash Redis~~ – not needed: the limit is shared through the database (migration 20).

## 6b. Accounts
- [ ] **"Delete my account" button** – today people have to email us (see the Privacy Policy).

## 7. Bug Bounty Marketplace ("Bid & Solve") – top planned feature
Owners post an error they can't fix with a fixed reward; fixers claim it, submit a fix, and get paid once it is verified.

**Workflow:** post bounty from an error (PULSE fills in stack, breadcrumbs, frequency) → fixers browse scrubbed details → fixer claims with a plan → owner picks one fixer → fixer submits a PR / patch → PULSE watches the error (3–7 days) → payment released → both sides rate each other.

- [x] **Phase 1 – basic:** post a bounty from an error, bounty list, claim with a plan, submit a fix, owner approves manually. Payment arranged outside PULSE. *(Live since `f4b4716`; fixer side still needs a two-account live test.)*
- [ ] **Phase 2 – payments:** Stripe Connect escrow (owner pays upfront), automatic release, PULSE fee, auto-release if the owner doesn't respond in 7 days.
- [ ] **Phase 3 – trust:** automatic fix check (error stops recurring), ratings, fixer profiles, disputes, GitHub-verified fixers.
- [ ] **Phase 4 – growth:** price bidding, bounties for security findings and code reviews, verified expert badges.
- [ ] **GitHub contribution credit:** fixers submit fixes as PRs from their own GitHub account, so a merged fix counts on their GitHub automatically. Public repos → real open-source contribution. Private repos → only an anonymous count (if the fixer enables private contributions), so PULSE also gives a verified-fix badge and a shareable certificate. Owner chooses whether the fixer may be credited publicly. PULSE can never add contributions itself – only real merged commits count.

**Legal checklist** (research only, not legal advice – confirm payments/tax with a lawyer and a CA):

*Bid & Solve is paid bug fixing (freelance coding, like Algora/IssueHunt), not security hacking (HackerOne/Bugcrowd). It needs less legal protection, but the Experts / security-testing feature needs more.*

- [ ] **Now (Phase 1 – no money moves, no license needed):**
  - [x] Terms of Service: marketplace section – PULSE is only a middleman, not part of the owner–fixer deal; fixers are not PULSE employees; who owns the fix code (fixer licenses it to the owner); fixers keep owner data confidential; age limit (18+); no users from sanctioned countries; limit on PULSE's liability; which country's law applies. *(Done: in Terms; a lawyer still has to read it.)*
  - [x] Remove "Pulse Inc." and `security@pulsehealth.io` from Terms unless we own that company name and domain. *(Done: removed.)*
  - [x] Privacy Policy: say bounty details and contact emails are shared with other users; list breadcrumbs, source maps, environment/release tags; replace the `[CONTACT_EMAIL]` placeholder. *(Done: names come from `PULSE_CONTACT_EMAIL` / `PULSE_OPERATOR_NAME` in Vercel.)*
  - [x] Grievance contact (name + email) – expected by India's IT Rules for platforms where users post content. *(Done: in the Privacy Policy.)*
  - [x] Keep the "error events deleted after 30 days" promise: add a daily cleanup job (nothing deletes them today), or remove the promise. *(Done: daily cleanup.)*
  - [ ] Follow India's DPDP Act 2023 (and GDPR if EU users): accurate privacy notice, account/data deletion on request.
- [ ] **Before Phase 2 (payments):**
  - [ ] Never hold user money ourselves (needs RBI Payment Aggregator approval). Use Stripe Connect or Razorpay Route – they are licensed and hold the money.
  - [ ] Register a business (sole proprietorship or private limited) to legally charge a fee.
  - [ ] GST registration for the PULSE fee (ask a CA about the limit for online services).
  - [ ] Check Section 194-O TDS (tax withheld from payouts by online marketplaces) with a CA.
  - [ ] Fixer checks via Stripe/Razorpay: identity, tax details, 18+, sanctions screening.
  - [ ] Payment rules in Terms: escrow, refunds, auto-release, disputes, PULSE fee.
  - [ ] Lawyer review of Terms + Privacy before taking real money.
- [ ] **Before launching security testing (Experts / security-finding bounties):**
  - [ ] Testing a site without the owner's permission is a crime under India's IT Act (Sections 43 & 66) – require verified domain ownership + written owner authorization for every test.
  - [ ] Safe-harbor rules in Terms (allowed scope, what testers must never do, responsible disclosure), like HackerOne/Bugcrowd.

**How the big platforms do it** (from their terms): HackerOne, Bugcrowd and IssueHunt all act as a middleman (not part of the work contract), pay out through a payment company, collect identity and tax details, block sanctioned countries, set an age limit, give the customer a license to the work, require confidentiality, and cap their own liability (HackerOne: $1,000). IssueHunt charges a 20% fee.

**Decisions needed before Phase 2:** PULSE fee %, Stripe Connect business account (country limits), who can be a fixer, fixed price vs bidding.

Starting point: `human_security_tests` (migration 09) and `src/app/dashboard/experts/page.tsx`.
