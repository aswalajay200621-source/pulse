-- 26_lock_server_only_tables.sql
-- SECURITY FIX: several "Service role ..." policies were written as
--   for all using (true) with check (true)   /   for insert with check (true)
-- without "to service_role", so they applied to EVERY role, including anonymous
-- visitors using the public anon key. Anyone could read (and possibly change or
-- delete) rows such as monitoring jobs and health check incidents.
--
-- The service role bypasses RLS anyway, so these policies are not needed:
-- drop them. Owner "select" policies stay, so users still see their own data.
-- Tables that don't exist in this database are skipped.

do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('github_webhook_events',  'Service can manage webhook events'),
      ('monitoring_incidents',   'Service can manage monitoring incidents'),
      ('monitoring_jobs',        'Service can manage monitoring jobs'),
      ('error_groups',           'Service role can insert error groups'),
      ('error_events',           'Service role can insert error events'),
      ('error_rate_limits',      'Service role only rate limits'),
      ('health_check_results',   'Service role can insert health check results'),
      ('health_check_incidents', 'Service role can manage hc incidents'),
      ('repo_status',            'Service role can manage repo status'),
      ('health_score_snapshots', 'Service role can manage health score snapshots')
    ) as t(tbl, pol)
  loop
    if to_regclass('public.' || item.tbl) is not null then
      execute format('drop policy if exists %I on public.%I', item.pol, item.tbl);
      execute format('alter table public.%I enable row level security', item.tbl);
      raise notice 'locked %', item.tbl;
    else
      raise notice 'skipped % (table does not exist)', item.tbl;
    end if;
  end loop;

  -- The error rate-limit function skips RLS (security definer) and was callable by
  -- anyone: only the server may call it.
  if to_regprocedure('public.upsert_error_rate_limit(uuid, timestamptz)') is not null then
    revoke all on function public.upsert_error_rate_limit(uuid, timestamptz) from public, anon, authenticated;
    grant execute on function public.upsert_error_rate_limit(uuid, timestamptz) to service_role;
  end if;
  if to_regprocedure('public.bump_perf_rate_limit(uuid, timestamptz)') is not null then
    grant execute on function public.bump_perf_rate_limit(uuid, timestamptz) to service_role;
  end if;
end $$;

NOTIFY pgrst, 'reload schema';
