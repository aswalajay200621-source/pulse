-- 30: SECURITY FIX. Anyone could list every public status page, with its internal app and user IDs.
-- Public status pages and badges are read by Pulse's server, so visitors never need this table.
-- Owners keep full access to their own rows, and only for apps that are really theirs.

alter table public.status_pages enable row level security;

drop policy if exists "Public can view enabled status pages" on public.status_pages;
drop policy if exists "Users can manage own status pages" on public.status_pages;
drop policy if exists "Owner can manage own status pages" on public.status_pages;
create policy "Owner can manage own status pages" on public.status_pages
  for all to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.applications a where a.id = application_id and a.user_id = auth.uid())
  );

revoke all on public.status_pages from anon;

notify pgrst, 'reload schema';
