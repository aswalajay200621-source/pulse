-- 28: "Did my last update break something?" and Telegram alerts.

-- One row each time Pulse sees that a site was updated. Written by the server only.
create table if not exists public.app_updates (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  fingerprint text not null,
  -- first = the version Pulse saw first, replaced = a newer update came before Pulse could decide
  verdict text not null check (verdict in ('first', 'checking', 'safe', 'look', 'broken', 'replaced')),
  reasons text[] not null default '{}',
  detected_at timestamptz not null default now(),
  decided_at timestamptz
);

create index if not exists idx_app_updates_app_time on public.app_updates (application_id, detected_at desc);
-- Two checks at the same moment can't record the same update twice
create unique index if not exists uq_app_updates_checking on public.app_updates (application_id) where (verdict = 'checking');
create unique index if not exists uq_app_updates_first on public.app_updates (application_id) where (verdict = 'first');

alter table public.app_updates enable row level security;
revoke all on public.app_updates from public, anon, authenticated;
grant select on public.app_updates to authenticated;
grant all on public.app_updates to service_role;

drop policy if exists "Owner can view own app updates" on public.app_updates;
create policy "Owner can view own app updates" on public.app_updates
  for select to authenticated using (auth.uid() = user_id);

-- Which Telegram chat gets a user's alerts. Server only, like notification_channels.
create table if not exists public.telegram_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chat_id bigint not null,
  connected_at timestamptz not null default now()
);

alter table public.telegram_links enable row level security;
revoke all on public.telegram_links from public, anon, authenticated;
grant all on public.telegram_links to service_role;

notify pgrst, 'reload schema';
