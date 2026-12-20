-- 25_performance.sql
-- Basic performance monitoring: page-load speed (Web Vitals) and API call timings,
-- sent by the Pulse browser SDK. Writes come only from /api/ingest/perf (service role).

-- 1. One row per page load
create table if not exists public.perf_page_views (
  id uuid default gen_random_uuid() primary key,
  application_id uuid not null references public.applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  route text not null,
  lcp_ms integer check (lcp_ms is null or lcp_ms between 0 and 600000),
  fcp_ms integer check (fcp_ms is null or fcp_ms between 0 and 600000),
  ttfb_ms integer check (ttfb_ms is null or ttfb_ms between 0 and 600000),
  load_ms integer check (load_ms is null or load_ms between 0 and 600000),
  inp_ms integer check (inp_ms is null or inp_ms between 0 and 600000),
  cls real check (cls is null or cls between 0 and 100),
  browser text,
  release text,
  environment text,
  created_at timestamptz not null default now()
);
create index if not exists idx_perf_pv_app_time on public.perf_page_views(application_id, created_at desc);

-- 2. API calls made by those pages (fetch / XHR)
create table if not exists public.perf_api_calls (
  id uuid default gen_random_uuid() primary key,
  application_id uuid not null references public.applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  method text not null,
  endpoint text not null,
  duration_ms integer not null check (duration_ms between 0 and 600000),
  status integer check (status is null or status between 0 and 999),
  created_at timestamptz not null default now()
);
create index if not exists idx_perf_api_app_time on public.perf_api_calls(application_id, created_at desc);

-- 3. RLS: owners can read their own data. No insert/update/delete policies:
--    only the service role (ingest endpoint) writes.
alter table public.perf_page_views enable row level security;
alter table public.perf_api_calls enable row level security;

drop policy if exists "Owner can view own page views" on public.perf_page_views;
create policy "Owner can view own page views" on public.perf_page_views
  for select using (auth.uid() = user_id);

drop policy if exists "Owner can view own api calls" on public.perf_api_calls;
create policy "Owner can view own api calls" on public.perf_api_calls
  for select using (auth.uid() = user_id);

-- 4. Per-key, per-minute rate limit counter (service role only)
create table if not exists public.perf_rate_limits (
  key_id uuid not null references public.ingest_keys(id) on delete cascade,
  window_minute timestamptz not null,
  count integer not null default 0,
  primary key (key_id, window_minute)
);
alter table public.perf_rate_limits enable row level security;

create or replace function public.bump_perf_rate_limit(p_key_id uuid, p_window timestamptz)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_count integer;
begin
  insert into public.perf_rate_limits (key_id, window_minute, count)
  values (p_key_id, p_window, 1)
  on conflict (key_id, window_minute)
  do update set count = perf_rate_limits.count + 1
  returning perf_rate_limits.count into v_count;
  -- Drop old windows now and then
  if random() < 0.01 then
    delete from public.perf_rate_limits where window_minute < now() - interval '1 hour';
  end if;
  return v_count;
end;
$$;
revoke all on function public.bump_perf_rate_limit(uuid, timestamptz) from public, anon, authenticated;

-- 5. Summaries (75th percentile, like Google's Web Vitals). security invoker:
--    RLS above limits them to the signed-in owner's rows.
create or replace function public.perf_page_summary(p_app_id uuid, p_since timestamptz)
returns table (
  route text, views bigint,
  lcp_p75 integer, fcp_p75 integer, ttfb_p75 integer, load_p75 integer, inp_p75 integer, cls_p75 real
)
language sql stable security invoker
set search_path = public
as $$
  select
    v.route,
    count(*) as views,
    (percentile_cont(0.75) within group (order by v.lcp_ms))::integer,
    (percentile_cont(0.75) within group (order by v.fcp_ms))::integer,
    (percentile_cont(0.75) within group (order by v.ttfb_ms))::integer,
    (percentile_cont(0.75) within group (order by v.load_ms))::integer,
    (percentile_cont(0.75) within group (order by v.inp_ms))::integer,
    (percentile_cont(0.75) within group (order by v.cls))::real
  from public.perf_page_views v
  where v.application_id = p_app_id and v.created_at >= p_since
  group by v.route
  order by count(*) desc
  limit 100;
$$;

create or replace function public.perf_api_summary(p_app_id uuid, p_since timestamptz)
returns table (
  method text, endpoint text, calls bigint, p75_ms integer, p95_ms integer, error_rate real
)
language sql stable security invoker
set search_path = public
as $$
  select
    a.method,
    a.endpoint,
    count(*) as calls,
    (percentile_cont(0.75) within group (order by a.duration_ms))::integer,
    (percentile_cont(0.95) within group (order by a.duration_ms))::integer,
    (avg(case when a.status is null or a.status = 0 or a.status >= 400 then 1 else 0 end))::real
  from public.perf_api_calls a
  where a.application_id = p_app_id and a.created_at >= p_since
  group by a.method, a.endpoint
  order by count(*) desc
  limit 100;
$$;

-- Whole-app p75 for the summary cards
create or replace function public.perf_app_overview(p_app_id uuid, p_since timestamptz)
returns table (
  views bigint, lcp_p75 integer, fcp_p75 integer, ttfb_p75 integer, load_p75 integer, inp_p75 integer, cls_p75 real
)
language sql stable security invoker
set search_path = public
as $$
  select
    count(*),
    (percentile_cont(0.75) within group (order by lcp_ms))::integer,
    (percentile_cont(0.75) within group (order by fcp_ms))::integer,
    (percentile_cont(0.75) within group (order by ttfb_ms))::integer,
    (percentile_cont(0.75) within group (order by load_ms))::integer,
    (percentile_cont(0.75) within group (order by inp_ms))::integer,
    (percentile_cont(0.75) within group (order by cls))::real
  from public.perf_page_views
  where application_id = p_app_id and created_at >= p_since;
$$;

NOTIFY pgrst, 'reload schema';
