-- 23: Deep Scan verification proves control of ONE hostname. If an application's URL
-- moves to a different hostname (by any path, including direct API updates), clear the
-- verification so a verified app can never be pointed at someone else's site.

create or replace function public.reset_domain_verification_on_host_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(substring(new.url from '^[A-Za-z][A-Za-z0-9+.-]*://([^/:?#]+)'))
     is distinct from
     lower(substring(old.url from '^[A-Za-z][A-Za-z0-9+.-]*://([^/:?#]+)')) then
    update public.domain_verifications
       set verified_at = null, expires_at = null, method = null
     where application_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_reset_domain_verification on public.applications;
create trigger trg_reset_domain_verification
  after update of url on public.applications
  for each row
  execute function public.reset_domain_verification_on_host_change();

-- Not callable directly by API users
revoke all on function public.reset_domain_verification_on_host_change() from public, anon, authenticated;
