-- 29: remember whether each alert's email was really sent, so a failed one is tried again.
-- pending = still to send, sent, failed = given up, off = the owner turned alert emails off.
-- Empty for alerts that never had an email.
alter table public.alerts add column if not exists email_state text
  check (email_state in ('pending', 'sent', 'failed', 'off'));
alter table public.alerts add column if not exists email_tries integer not null default 0;

create index if not exists idx_alerts_email_pending on public.alerts (created_at) where (email_state = 'pending');

notify pgrst, 'reload schema';
