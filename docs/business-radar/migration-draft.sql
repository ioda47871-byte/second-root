-- DRAFT ONLY (Business Radar #z6s89a). NOT under supabase/migrations and NOT applied.
-- Applying this needs separate owner approval (see docs/business-radar/README.md §5).
-- Separate tables: does not touch sales_* enums, send gates or the existing send flow.

create table if not exists radar_candidates (
  id text primary key,
  owner_id uuid not null references auth.users (id),
  target_kind text not null check (target_kind in ('company', 'public_request')),
  lead_type text not null check (lead_type in ('explicit_request', 'partnership', 'potential')),
  recruit_status text not null check (recruit_status in ('new', 'ongoing', 'closed', 'unknown')),
  payload jsonb not null,            -- the validated Candidate (lib/radar/model.ts), re-validated on read
  approval_fingerprint text,         -- null = not approved; must equal approvalFingerprint(payload)
  current_state text not null default 'unreviewed',
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists radar_dnc (
  key text primary key check (key ~ '^(name|site|source):'),
  label text not null,
  added_at timestamptz not null default now()
);

alter table radar_candidates enable row level security;
alter table radar_dnc enable row level security;
-- Policies: admin only, mirroring the existing admin check. To be written and
-- reviewed together with the approval; no anon/public access.
