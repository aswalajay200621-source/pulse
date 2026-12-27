-- 32: how each scheduled job run went, and alerts straight to a phone or computer.

-- One row per run. finished_at is empty while a job that said "I started" is still running.
create table if not exists public.heartbeat_runs (
  id uuid primary key default gen_random_uuid(),
  monitor_id uuid not null references public.heartbeat_monitors(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz,
  finished_at timestamptz,
  ok boolean,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists idx_heartbeat_runs_monitor on public.heartbeat_runs (monitor_id, created_at desc);
create index if not exists idx_heartbeat_runs_created on public.heartbeat_runs (created_at);

alter table public.heartbeat_runs enable row level security;
revoke all on public.heartbeat_runs from public, anon, authenticated;
grant select on public.heartbeat_runs to authenticated;
grant all on public.heartbeat_runs to service_role;
drop policy if exists "Owner can view own job runs" on public.heartbeat_runs;
create policy "Owner can view own job runs" on public.heartbeat_runs
  for select to authenticated using (auth.uid() = user_id);

-- Two more places alerts can go to
alter table public.notification_channels add column if not exists teams_webhook_url text;
alter table public.notification_channels add column if not exists google_webhook_url text;

-- Browsers that asked for alerts. Whoever knows an endpoint can address that device: server only.
create table if not exists public.push_devices (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_push_devices_user on public.push_devices (user_id);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from public, anon, authenticated;
grant all on public.push_devices to service_role;

-- Keys Pulse makes for itself. Server only.
create table if not exists public.server_settings (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
alter table public.server_settings enable row level security;
revoke all on public.server_settings from public, anon, authenticated;
grant all on public.server_settings to service_role;

notify pgrst, 'reload schema';
