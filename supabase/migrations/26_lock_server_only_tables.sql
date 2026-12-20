-- 26_lock_server_only_tables.sql
-- SECURITY FIX: several "Service role ..." policies were written as
--   for all using (true) with check (true)   /   for insert with check (true)
-- without "to service_role", so they applied to EVERY role, including anonymous
-- visitors using the public anon key. Anyone could read (and possibly change or
-- delete) rows such as monitoring jobs and health check incidents.
--
-- The service role bypasses RLS anyway, so these policies are not needed:
-- drop them. Owner "select" policies stay, so users still see their own data.

drop policy if exists "Service can manage webhook events" on public.github_webhook_events;
drop policy if exists "Service can manage monitoring incidents" on public.monitoring_incidents;
drop policy if exists "Service can manage monitoring jobs" on public.monitoring_jobs;
drop policy if exists "Service role can insert error groups" on public.error_groups;
drop policy if exists "Service role can insert error events" on public.error_events;
drop policy if exists "Service role only rate limits" on public.error_rate_limits;
drop policy if exists "Service role can insert health check results" on public.health_check_results;
drop policy if exists "Service role can manage hc incidents" on public.health_check_incidents;
drop policy if exists "Service role can manage repo status" on public.repo_status;
drop policy if exists "Service role can manage health score snapshots" on public.health_score_snapshots;

-- Make sure RLS stays on for all of them
alter table public.github_webhook_events enable row level security;
alter table public.monitoring_incidents enable row level security;
alter table public.monitoring_jobs enable row level security;
alter table public.error_groups enable row level security;
alter table public.error_events enable row level security;
alter table public.error_rate_limits enable row level security;
alter table public.health_check_results enable row level security;
alter table public.health_check_incidents enable row level security;
alter table public.repo_status enable row level security;
alter table public.health_score_snapshots enable row level security;

-- The error rate-limit function skips RLS (security definer) and was callable by
-- anyone: only the server may call it.
revoke all on function public.upsert_error_rate_limit(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.upsert_error_rate_limit(uuid, timestamptz) to service_role;
grant execute on function public.bump_perf_rate_limit(uuid, timestamptz) to service_role;

NOTIFY pgrst, 'reload schema';
