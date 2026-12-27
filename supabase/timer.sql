-- Pulse: check all apps every 5 minutes. Paste into the Supabase SQL Editor and press Run.
-- Nothing to fill in: the timer makes its own secret. Safe to run again (it then gets a new secret).
-- Needs migration 32. For another copy of Pulse, change the address below.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $do$
declare
  new_secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  old_id uuid;
begin
  select id into old_id from vault.secrets where name = 'pulse_timer_secret';
  if old_id is null then
    perform vault.create_secret(new_secret, 'pulse_timer_secret');
  else
    perform vault.update_secret(old_id, new_secret);
  end if;
  -- Pulse itself only gets a fingerprint of it
  insert into public.server_settings (key, value)
  values ('timer_secret_sha256', encode(sha256(convert_to(new_secret, 'UTF8')), 'hex'))
  on conflict (key) do update set value = excluded.value;
end
$do$;

select cron.schedule('pulse-checks', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://pulse-woad-nine.vercel.app/api/monitoring/run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'pulse_timer_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$job$);

-- Every timer in this project
select jobname, schedule, active from cron.job order by jobname;
