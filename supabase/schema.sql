-- Run this SQL in your Supabase Project -> SQL Editor
-- Safe to run on both brand-new projects and existing projects (uses IF NOT EXISTS).
-- Adds partial/split guest entry tracking (`checked_in_count` and `check_in_logs`).

create table if not exists public.guests (
  pass_id text primary key,
  guest_name text not null,
  family_name text not null,
  member_count integer not null default 1 check (member_count >= 1 and member_count <= 20),
  kids_count integer not null default 0 check (kids_count >= 0 and kids_count <= 15),
  emp_code text not null default '',
  department text not null default '',
  member_names text[] not null default '{}',
  kid_names text[] not null default '{}',
  food_preference text not null default 'Veg' check (food_preference in ('Veg', 'Non-Veg', 'Both', 'Jain')),
  phone text not null default '',
  note text not null default '',
  checked_in boolean not null default false,
  checked_in_at timestamptz null,
  checked_in_count integer not null default 0 check (checked_in_count >= 0),
  check_in_logs jsonb not null default '[]'::jsonb,
  source text not null default 'web_form' check (source in ('web_form', 'google_form', 'host_manual')),
  created_at timestamptz not null default now()
);

-- Upgrade existing `public.guests` tables safely without losing any registered guests
alter table public.guests
  add column if not exists checked_in_count integer not null default 0;

alter table public.guests
  add column if not exists check_in_logs jsonb not null default '[]'::jsonb;

-- Backfill already checked-in legacy guests so their full headcount reflects as entered
update public.guests
set checked_in_count = greatest(1, member_count + kids_count)
where checked_in = true and checked_in_count = 0;

create index if not exists idx_guests_created_at on public.guests (created_at desc);
create index if not exists idx_guests_checked_in on public.guests (checked_in);

create table if not exists public.admin_config (
  id text primary key default 'primary',
  admin_id text not null,
  salt text not null,
  password_hash text not null,
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security so public client requests cannot read guest phone numbers or modify records directly.
-- Server routes authenticate with SUPABASE_SERVICE_ROLE_KEY (which bypasses RLS safely on the backend).
alter table public.guests enable row level security;
alter table public.admin_config enable row level security;

-- Refresh PostgREST schema cache immediately
notify pgrst, 'reload schema';
