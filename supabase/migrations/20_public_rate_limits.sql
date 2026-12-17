-- Shared per-IP rate limit for public endpoints (status pages, badges, heartbeat pings).
-- Replaces the per-instance in-memory Map, which does not work across Vercel serverless instances.
-- IPs are stored only as SHA-256 hashes. Only the service role can touch this table or function.

create table if not exists public.public_rate_limits (
  bucket text not null,
  ip_hash text not null,
  window_start timestamptz not null,
  count integer not null default 1,
  primary key (bucket, ip_hash, window_start)
);

create index if not exists public_rate_limits_window_idx
  on public.public_rate_limits (window_start);

alter table public.public_rate_limits enable row level security;
-- No policies: anon/authenticated get no access; the service role bypasses RLS.

create or replace function public.hit_public_rate_limit(
  p_bucket text,
  p_ip_hash text,
  p_window timestamptz
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.public_rate_limits (bucket, ip_hash, window_start, count)
  values (p_bucket, p_ip_hash, p_window, 1)
  on conflict (bucket, ip_hash, window_start)
  do update set count = public_rate_limits.count + 1
  returning public_rate_limits.count into v_count;

  -- Opportunistic cleanup of old windows (~1% of calls)
  if random() < 0.01 then
    delete from public.public_rate_limits where window_start < now() - interval '1 hour';
  end if;

  return v_count;
end;
$$;

revoke all on function public.hit_public_rate_limit(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.hit_public_rate_limit(text, text, timestamptz) to service_role;
