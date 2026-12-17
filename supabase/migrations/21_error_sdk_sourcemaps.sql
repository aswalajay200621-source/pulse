-- ==============================================================================
-- PULSE – Error SDK + Source Maps
-- Run in the Supabase SQL Editor BEFORE deploying the code that uses it.
-- Additive only: new columns, one new table. No existing data is changed.
-- ==============================================================================

-- 1. Key kinds: 'ingest' (public pk_ keys, browser-safe, send errors only)
--    and 'upload' (secret pu_ keys, used at build time to upload source maps).
alter table public.ingest_keys
  add column if not exists kind text not null default 'ingest';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'ingest_keys_kind_check'
  ) then
    alter table public.ingest_keys
      add constraint ingest_keys_kind_check check (kind in ('ingest', 'upload'));
  end if;
end $$;

-- 2. Richer error events from the SDK
alter table public.error_events
  add column if not exists environment text,
  add column if not exists breadcrumbs jsonb,
  add column if not exists symbolicated boolean not null default false,
  add column if not exists raw_stack_excerpt text;   -- minified stack, kept only when symbolicated

-- 3. Uploaded source maps, keyed by app + release + URL path of the minified file
create table if not exists public.source_maps (
  id uuid default gen_random_uuid() primary key,
  application_id uuid references public.applications(id) on delete cascade not null,
  user_id uuid references auth.users(id) on delete cascade not null,
  release text not null,
  file_path text not null,          -- e.g. /_next/static/chunks/main-abc123.js
  map_content text not null,
  size_bytes integer not null,
  uploaded_at timestamptz default now() not null,
  constraint uq_source_map_app_release_path unique (application_id, release, file_path)
);

create index if not exists idx_source_maps_app_release on public.source_maps(application_id, release);

alter table public.source_maps enable row level security;

-- Owners can see and delete their maps; uploads go through the API (service role).
drop policy if exists "Owner can view own source maps" on public.source_maps;
create policy "Owner can view own source maps" on public.source_maps
  for select using (auth.uid() = user_id);

drop policy if exists "Owner can delete own source maps" on public.source_maps;
create policy "Owner can delete own source maps" on public.source_maps
  for delete using (auth.uid() = user_id);
