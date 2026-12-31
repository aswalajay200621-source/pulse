-- 34: AUDIT FIXES. Run this AFTER the matching code is live. Safe to run twice. Deletes nothing.
-- 1. Signed-in users could change more than Pulse's own pages let them, by talking to the database directly.
-- 2. The rules for "testing by real people" asked each other in circles, so every read failed.
-- 3. Deep Scan results couldn't be saved.

-- 1. Users may only change what the pages offer. Pulse's server does the rest.
revoke insert, update on public.alerts from anon, authenticated;
grant update (is_read) on public.alerts to authenticated;

revoke insert, update on public.error_groups from anon, authenticated;
grant update (status) on public.error_groups to authenticated;

revoke insert, update on public.security_findings from anon, authenticated;
grant update (status, resolved_at, ignore_reason) on public.security_findings to authenticated;

revoke insert, update on public.ingest_keys from anon, authenticated;
grant update (revoked_at) on public.ingest_keys to authenticated;

revoke insert, update on public.flow_checks from anon, authenticated;
revoke insert, update on public.monitoring_checks from anon, authenticated;
revoke insert, update on public.security_scans from anon, authenticated;
revoke insert, update on public.weekly_reports from anon, authenticated;
revoke insert, update on public.expiry_reminders from anon, authenticated;

-- Very long texts can't be saved, even around Pulse's own checks. Existing rows are left alone.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'applications_sane_lengths') then
    alter table public.applications add constraint applications_sane_lengths check (
      char_length(name) <= 200 and char_length(url) <= 2048 and char_length(coalesce(description, '')) <= 2000
    ) not valid;
  end if;
end $$;

-- 2. Two small helpers answer the question without going through the other table's rules.
create or replace function public.owns_test_request(p_request uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.test_requests r where r.id = p_request and r.owner_id = auth.uid());
$$;
create or replace function public.invited_to_test(p_request uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.test_invites i where i.request_id = p_request and i.tester_id = auth.uid());
$$;
create or replace function public.sees_test_report(p_report uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.test_reports rep join public.test_requests req on req.id = rep.request_id
    where rep.id = p_report and (rep.reporter_id = auth.uid() or req.owner_id = auth.uid()));
$$;
revoke all on function public.owns_test_request(uuid), public.invited_to_test(uuid), public.sees_test_report(uuid) from public, anon;
grant execute on function public.owns_test_request(uuid), public.invited_to_test(uuid), public.sees_test_report(uuid) to authenticated, service_role;

drop policy if exists "Owners and invited testers can view test requests" on public.test_requests;
drop policy if exists "Owners can manage own test requests" on public.test_requests;
create policy "Owners and invited testers can view test requests" on public.test_requests
  for select to authenticated using (auth.uid() = owner_id or public.invited_to_test(id));

drop policy if exists "Testers and request owners can view invites" on public.test_invites;
create policy "Testers and request owners can view invites" on public.test_invites
  for select to authenticated using (auth.uid() = tester_id or public.owns_test_request(request_id));

drop policy if exists "Reporter and request owner can view reports" on public.test_reports;
create policy "Reporter and request owner can view reports" on public.test_reports
  for select to authenticated using (auth.uid() = reporter_id or public.owns_test_request(request_id));

drop policy if exists "Reporter and owner can view messages" on public.report_messages;
create policy "Reporter and owner can view messages" on public.report_messages
  for select to authenticated using (public.sees_test_report(report_id));

-- Only Pulse's server writes these: it checks invites, ownership and rewards first
drop policy if exists "Owners can create invites" on public.test_invites;
drop policy if exists "Testers can update own invite status" on public.test_invites;
drop policy if exists "Accepted testers can insert reports" on public.test_reports;
drop policy if exists "Owner or reporter can update reports" on public.test_reports;
drop policy if exists "Reporter and owner can insert messages" on public.report_messages;
revoke insert, update, delete on public.test_requests, public.test_invites, public.test_reports, public.report_messages from anon, authenticated;
revoke select on public.test_requests, public.test_invites, public.test_reports, public.report_messages, public.tester_profiles from anon;

-- A tester's contact details were readable by anyone. Now only by the tester; Pulse's server shows the public part.
drop policy if exists "Users can view own tester profile" on public.tester_profiles;
create policy "Users can view own tester profile" on public.tester_profiles
  for select to authenticated using (auth.uid() = user_id);

-- 3. Deep Scan couldn't save anything it found: every issue had to belong to a normal scan.
alter table public.security_findings alter column scan_id drop not null;

notify pgrst, 'reload schema';
