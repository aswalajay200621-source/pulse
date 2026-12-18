-- 22: Keep the browser-safe ingest key (pk_) readable so the dashboard can always
-- show a ready-to-paste setup snippet. pk_ keys are public by design (they ship in
-- page HTML and can only send reports). Secret upload keys (pu_) are never stored raw.

alter table public.ingest_keys add column if not exists public_key text;

alter table public.ingest_keys drop constraint if exists ingest_keys_public_key_only_ingest;
alter table public.ingest_keys add constraint ingest_keys_public_key_only_ingest
  check (public_key is null or (kind = 'ingest' and public_key like 'pk\_%'));
