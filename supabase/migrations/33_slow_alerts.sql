-- 33: alerts when an app gets slow.

-- One row per slow spell. resolved_at is empty while it is still slow.
create table if not exists public.slow_spells (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('site', 'visitors')),
  targets text[] not null default '{}',
  -- false: the owner heard about the same thing less than a day before, so nothing was sent
  notified boolean not null default true,
  started_at timestamptz not null default now(),
  resolved_at timestamptz
);
-- Two runs at once can't both start one, so nobody gets the same alert twice
create unique index if not exists idx_slow_spells_open on public.slow_spells (application_id, kind) where resolved_at is null;
create index if not exists idx_slow_spells_resolved on public.slow_spells (resolved_at);

alter table public.slow_spells enable row level security;
revoke all on public.slow_spells from public, anon, authenticated;
grant all on public.slow_spells to service_role;

create index if not exists idx_perf_pv_time on public.perf_page_views (created_at);
create index if not exists idx_perf_api_time on public.perf_api_calls (created_at);

-- What is slow now, plus everything measured for the apps in p_open (to see whether they are fast again).
--   site:  Pulse's own checks. typical_ms is the middle value.
--   page / data: real visits. typical_ms is what the slowest quarter waited at least.
create or replace function public.slow_spots(
  p_open uuid[],
  p_checks_since timestamptz,
  p_visits_since timestamptz,
  p_min_slow_checks integer,
  p_min_visits integer,
  p_page_ms integer,
  p_data_ms integer
)
returns table (
  application_id uuid, user_id uuid, name text, url text,
  kind text, target text, samples bigint, slow bigint, failed bigint, last_slow boolean, typical_ms integer
)
language sql stable security invoker
set search_path = public
as $$
  with found as (
    select c.application_id, 'site'::text as kind, ''::text as target, count(*) as samples,
      count(*) filter (where c.status = 'degraded') as slow,
      count(*) filter (where c.status = 'down') as failed,
      (array_agg(c.status = 'degraded' order by c.checked_at desc))[1] as last_slow,
      (percentile_cont(0.5) within group (order by c.response_time))::integer as typical_ms
    from public.monitoring_checks c
    where c.checked_at >= p_checks_since and c.check_type = 'website'
    group by c.application_id
    having count(*) filter (where c.status = 'degraded') >= p_min_slow_checks or c.application_id = any(p_open)
    union all
    select v.application_id, 'page', v.route, count(*), 0, 0, null,
      (percentile_cont(0.75) within group (order by coalesce(v.lcp_ms, v.load_ms)))::integer
    from public.perf_page_views v
    where v.created_at >= p_visits_since and coalesce(v.lcp_ms, v.load_ms) is not null
      and lower(coalesce(v.environment, '')) not in ('development', 'dev', 'local', 'test')
    group by v.application_id, v.route
    having count(*) >= p_min_visits
      and (percentile_cont(0.75) within group (order by coalesce(v.lcp_ms, v.load_ms)) > p_page_ms or v.application_id = any(p_open))
    union all
    select a.application_id, 'data', a.method || ' ' || a.endpoint, count(*), 0, 0, null,
      (percentile_cont(0.75) within group (order by a.duration_ms))::integer
    from public.perf_api_calls a
    where a.created_at >= p_visits_since
    group by a.application_id, a.method, a.endpoint
    having count(*) >= p_min_visits
      and (percentile_cont(0.75) within group (order by a.duration_ms) > p_data_ms or a.application_id = any(p_open))
  )
  select f.application_id, app.user_id, app.name::text, app.url::text, f.kind, f.target, f.samples, f.slow, f.failed, f.last_slow, f.typical_ms
  from found f
  join public.applications app on app.id = f.application_id
  order by f.typical_ms desc nulls last
  limit 1000;
$$;
revoke all on function public.slow_spots(uuid[], timestamptz, timestamptz, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.slow_spots(uuid[], timestamptz, timestamptz, integer, integer, integer, integer) to service_role;

notify pgrst, 'reload schema';
