-- =============================================================================
-- Get Active — Phase 1 foundation
-- 0100: schemas, enums, shared helpers, universities
--
-- Multi-university from day one (spec §45-46): every university-specific entity
-- carries a university_id and is isolated by Row Level Security.
-- =============================================================================

-- Private schema for helper functions. It is NOT exposed through the Supabase
-- Data API, so these functions cannot be called directly by clients.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create extension if not exists citext with schema extensions;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------

-- The six standard public account types (spec §8). University Admin is NOT an
-- account type; it is a separate administrative role (see university_admins).
create type public.account_type as enum (
  'student',
  'faculty',
  'staff',
  'active_member',
  'alumni',
  'active_alum'
);

-- Every role that can hold permissions: the six account types plus the separate
-- university_admin role.
create type public.app_role as enum (
  'student',
  'faculty',
  'staff',
  'active_member',
  'alumni',
  'active_alum',
  'university_admin'
);

-- University affiliation verification (spec §9-§14, §47).
create type public.verification_status as enum (
  'unverified',
  'pending',
  'verified',
  'rejected'
);

create type public.application_status as enum (
  'pending',
  'approved',
  'rejected',
  'withdrawn'
);

-- -----------------------------------------------------------------------------
-- Shared trigger: keep updated_at current
-- -----------------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Universities
-- -----------------------------------------------------------------------------
create table public.universities (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 200),
  short_name  text check (char_length(short_name) <= 32),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  timezone    text not null default 'America/New_York',
  city        text,
  state       text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.universities is
  'Tenant root. Every university-specific entity references a university (spec §46).';

create trigger universities_set_updated_at
  before update on public.universities
  for each row execute function private.set_updated_at();

-- Email domains used for automated university verification in Phase 2.
create table public.university_email_domains (
  university_id uuid not null references public.universities (id) on delete cascade,
  domain        extensions.citext not null check (domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  -- Which account types this domain can verify (e.g. students vs faculty mail).
  verifies      public.account_type[] not null default '{student}',
  created_at    timestamptz not null default now(),
  primary key (university_id, domain)
);

create unique index university_email_domains_domain_key
  on public.university_email_domains (domain);
