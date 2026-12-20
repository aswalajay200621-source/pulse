-- 24: Bug Bounty Marketplace – Phase 1 (no money moves through PULSE yet).
-- Owners post an error with a fixed reward; fixers claim it with a plan; the owner
-- picks one; the fixer submits a fix; the owner approves. Payment is arranged directly.
--
-- Security model: users can only READ through RLS. Every write goes through PULSE
-- server actions (service role) that check ownership and the allowed status changes,
-- so nobody can skip steps or edit someone else's bounty through the API.

create table if not exists public.bounties (
  id uuid default gen_random_uuid() primary key,
  owner_id uuid references auth.users(id) on delete cascade not null,
  application_id uuid references public.applications(id) on delete set null,
  error_group_id uuid references public.error_groups(id) on delete set null,
  title text not null check (char_length(title) between 5 and 150),
  description text not null check (char_length(description) between 20 and 5000),
  reward_amount integer not null check (reward_amount between 1 and 100000),
  currency text not null default 'USD' check (currency in ('USD', 'EUR', 'GBP', 'INR')),
  framework text check (char_length(framework) <= 40),
  deadline_days integer not null default 7 check (deadline_days between 1 and 60),
  -- Scrubbed copy of the error at posting time (title, stack, breadcrumbs, counts).
  -- Fixers never get access to the owner's error tables.
  error_snapshot jsonb,
  allow_public_credit boolean not null default false,
  status text not null default 'open'
    check (status in ('open', 'assigned', 'submitted', 'completed', 'cancelled')),
  assigned_claim_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists idx_bounties_status on public.bounties(status, created_at desc);
create index if not exists idx_bounties_owner on public.bounties(owner_id);

create table if not exists public.bounty_claims (
  id uuid default gen_random_uuid() primary key,
  bounty_id uuid references public.bounties(id) on delete cascade not null,
  fixer_id uuid references auth.users(id) on delete cascade not null,
  plan text not null check (char_length(plan) between 20 and 3000),
  github_username text check (github_username ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$'),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'not_selected', 'withdrawn', 'submitted', 'approved', 'released')),
  submission_url text check (submission_url is null or submission_url ~ '^https://'),
  submission_notes text check (char_length(submission_notes) <= 5000),
  owner_note text check (char_length(owner_note) <= 2000),
  submitted_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (bounty_id, fixer_id)
);

create index if not exists idx_bounty_claims_bounty on public.bounty_claims(bounty_id);
create index if not exists idx_bounty_claims_fixer on public.bounty_claims(fixer_id);

alter table public.bounties
  drop constraint if exists bounties_assigned_claim_fk;
alter table public.bounties
  add constraint bounties_assigned_claim_fk
  foreign key (assigned_claim_id) references public.bounty_claims(id) on delete set null;

alter table public.bounties enable row level security;
alter table public.bounty_claims enable row level security;

-- Signed-in users can browse non-cancelled bounties; owners always see their own.
drop policy if exists "Signed-in users can view bounties" on public.bounties;
create policy "Signed-in users can view bounties" on public.bounties
  for select to authenticated
  using (status <> 'cancelled' or owner_id = auth.uid());

-- A claim is visible to the fixer who made it and to the bounty owner.
drop policy if exists "Fixer or owner can view claims" on public.bounty_claims;
create policy "Fixer or owner can view claims" on public.bounty_claims
  for select to authenticated
  using (
    fixer_id = auth.uid()
    or exists (select 1 from public.bounties b where b.id = bounty_id and b.owner_id = auth.uid())
  );

-- No insert/update/delete policies: writes only via server actions (service role).
