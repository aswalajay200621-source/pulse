-- 27: Slack / Discord alert channels, and a stricter rule for maintenance windows.

-- Webhook URLs are secrets (anyone holding one can post to the channel), so this table has
-- RLS on and NO policies: only the server (service role) can read or write it. The browser
-- only ever sees a masked version through a server action.
create table if not exists public.notification_channels (
  user_id uuid primary key references auth.users(id) on delete cascade,
  slack_webhook_url text,
  discord_webhook_url text,
  min_severity text not null default 'low' check (min_severity in ('low', 'medium', 'high')),
  updated_at timestamptz not null default now()
);

alter table public.notification_channels enable row level security;
revoke all on public.notification_channels from public, anon, authenticated;
grant all on public.notification_channels to service_role;

-- A maintenance window pauses an app's checks, so the app must belong to the same user.
drop policy if exists "Users can manage own maintenance windows" on public.maintenance_windows;
create policy "Users can manage own maintenance windows" on public.maintenance_windows
  for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.applications a
      where a.id = application_id and a.user_id = auth.uid()
    )
  );

create index if not exists idx_maintenance_windows_app_time
  on public.maintenance_windows (application_id, ends_at);

notify pgrst, 'reload schema';
