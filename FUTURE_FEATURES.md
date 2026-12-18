# Future Features

Planned features for PULSE after launch. Build order depends on user feedback.

## 1. Easier setup (goal: simpler than Sentry)
- [ ] **Key already filled in** – create the `pk_` key when an app is added and show a ready-to-copy snippet with it inside.
- [ ] **"Set up with AI" button** – copies a ready prompt (with the key) for Claude Code / Cursor / Copilot.
- [ ] **One-click GitHub setup** – PULSE opens a pull request that adds the SDK, server error hook, `/api/health` route and source map upload. User just merges.
- [ ] **Vercel integration** – "Add to Vercel" writes the `pk_` / `pu_` keys into Vercel env vars automatically.
- [ ] **npm package** (`@<scope>/sdk`) – `npm install` instead of downloading files; includes a `withPulse()` wrapper for `next.config` that uploads source maps during the build.
- [ ] **Server errors with zero code** – Vercel Log Drains (check which Vercel plans support it).
- [ ] **Auto-fetch public source maps** (opt-in) – no upload step needed.
- [ ] **Turn things on by default** – run a security scan as soon as an app is added; enable the status page by default.

## 2. Error tracking extras (Phase 1)
- [ ] **User info on errors** – `Pulse.setUser({ id, email })` to see which user hit the error.
- [ ] **Feedback widget** – a "Report a bug" button for end users.
- [ ] **Page speed** – page load time and Core Web Vitals per page.

## 3. Performance (Phase 2)
- [ ] **API & database timing** – how long each call takes; slowest list.
- [ ] **Tracing** – follow one request from browser → server → database.
- [ ] **Performance tab** in the dashboard.

## 4. Heavy features (Phase 3)
- [ ] **Session replay** – record only when an error happens (to save storage).
- [ ] **Profiling** – find slow functions.
- [ ] **More languages** – Python, then others (PULSE is JavaScript-only today).

## 5. Alerts & teams
- [ ] **Slack / Discord alerts**.
- [ ] **Webhooks & escalation emails** – columns exist (migration 19); delivery not wired.
- [ ] **Assign errors to teammates**; Jira / Linear links.

## 6. Monitoring extras
- [ ] **Flow Checks UI** – multi-step user journey checks (route + migration 15 exist).
- [ ] **Maintenance Windows UI** – schedule planned downtime (table in migration 18 exists).
- [ ] **Multi-region checks** – `check_region` column exists (migration 18).
- [ ] **Move public rate limit to Upstash Redis** (post-beta).

## 7. Marketplace (top planned feature)
- [ ] **Paid Bug Bounty & Code Review Marketplace** – owners post a bug or review request with a reward; verified testers bid, submit a fix or report, and get paid once accepted. Starting point: `human_security_tests` (migration 09) and `src/app/dashboard/experts/page.tsx`.
