-- 31: SECURITY FIX. A signed-in user could change some rows directly, without going through Pulse:
-- mark any website as "verified" (and Deep Scan it), or attach records to someone else's app.
-- Run this AFTER the matching code is live: that code writes the locked tables from the server.

-- 1. Only Pulse's server decides who owns a website, keeps the scan log and links GitHub accounts.
--    Owners can still read their own rows, and disconnect GitHub.
revoke insert, update, delete on public.domain_verifications from anon, authenticated;
revoke insert, update, delete on public.deep_scans from anon, authenticated;
revoke insert, update on public.github_installations from anon, authenticated;

-- 2. Whatever else a user saves for an app must be for their own app.
--    "Restrictive" means this is required on top of the rules that already exist.
do $$
declare
  t text;
begin
  foreach t in array array['scan_consents', 'ingest_keys', 'heartbeat_monitors', 'flow_checks', 'maintenance_windows', 'expiry_items'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "Only for your own apps" on public.%I', t);
      execute format(
        'create policy "Only for your own apps" on public.%I as restrictive for all to authenticated
           using (true)
           with check (application_id is null or exists (
             select 1 from public.applications a where a.id = application_id and a.user_id = auth.uid()))', t);
    end if;
  end loop;
end $$;

drop policy if exists "Only for your own apps" on public.github_repositories;
create policy "Only for your own apps" on public.github_repositories
  as restrictive for all to authenticated
  using (true)
  with check (
    exists (select 1 from public.github_installations i
             where i.installation_id = github_repositories.installation_id and i.user_id = auth.uid())
    and (application_id is null or exists (
      select 1 from public.applications a where a.id = application_id and a.user_id = auth.uid()))
  );

-- 3. Clean up anything already attached to an app that belongs to someone else.
delete from public.domain_verifications v
 using public.applications a
 where a.id = v.application_id and a.user_id <> v.user_id;
update public.ingest_keys k set revoked_at = now()
  from public.applications a
 where a.id = k.application_id and a.user_id <> k.user_id and k.revoked_at is null;

notify pgrst, 'reload schema';
