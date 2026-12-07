-- =============================================================================
-- 0300: Active Member applications, audit log, profile lifecycle triggers and
--       privileged RPCs.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Audit log (spec §15, §40, §44): append-only. Rows are written only by
-- SECURITY DEFINER functions and triggers; no client can insert, update or delete.
-- -----------------------------------------------------------------------------
create table public.audit_log (
  id            bigint generated always as identity primary key,
  university_id uuid references public.universities (id) on delete set null,
  actor_id      uuid references public.profiles (id) on delete set null,
  action        text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_table  text,
  target_id     text,
  metadata      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create index audit_log_university_created_idx on public.audit_log (university_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id);

create or replace function private.write_audit(
  p_university_id uuid,
  p_action text,
  p_target_table text,
  p_target_id text,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (university_id, actor_id, action, target_table, target_id, metadata)
  values (p_university_id, auth.uid(), p_action, p_target_table, p_target_id, coalesce(p_metadata, '{}'::jsonb));
$$;

revoke all on function private.write_audit(uuid, text, text, text, jsonb) from public;

-- -----------------------------------------------------------------------------
-- Active Member applications (spec §12: "Must apply and be approved before
-- enhanced permissions activate.")
-- -----------------------------------------------------------------------------
create table public.active_member_applications (
  id                    uuid primary key default gen_random_uuid(),
  applicant_id          uuid not null references public.profiles (id) on delete cascade,
  university_id         uuid not null references public.universities (id) on delete cascade,
  organization_name     text not null check (char_length(organization_name) between 2 and 120),
  organization_category text not null check (char_length(organization_category) between 2 and 60),
  applicant_role_title  text not null check (char_length(applicant_role_title) between 2 and 80),
  description           text not null check (char_length(description) between 20 and 2000),
  contact_email         extensions.citext
                          check (contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status                public.application_status not null default 'pending',
  reviewer_id           uuid references public.profiles (id) on delete set null,
  reviewed_at           timestamptz,
  review_notes          text check (char_length(review_notes) <= 2000),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint active_member_applications_review_consistency check (
    (status in ('pending', 'withdrawn') and reviewer_id is null and reviewed_at is null)
    or (status in ('approved', 'rejected') and reviewed_at is not null)
  )
);

-- One open application per applicant.
create unique index active_member_applications_one_pending
  on public.active_member_applications (applicant_id)
  where status = 'pending';
create index active_member_applications_university_status_idx
  on public.active_member_applications (university_id, status);

create trigger active_member_applications_set_updated_at
  before update on public.active_member_applications
  for each row execute function private.set_updated_at();

-- Applicants may only edit the content of their own PENDING application, or
-- withdraw it. Status changes to approved/rejected only happen through
-- review_active_member_application().
create or replace function private.guard_application_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Privileged paths: SECURITY DEFINER functions (which run as the owner role) and
  -- the service role. Ordinary clients run as `authenticated`.
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if old.status <> 'pending' then
    raise exception 'Only pending applications can be changed' using errcode = '42501';
  end if;
  if new.status not in ('pending', 'withdrawn') then
    raise exception 'Applications can only be reviewed by an authorized reviewer'
      using errcode = '42501';
  end if;
  if new.applicant_id <> old.applicant_id
     or new.university_id <> old.university_id
     or new.reviewer_id is distinct from old.reviewer_id
     or new.reviewed_at is distinct from old.reviewed_at
     or new.review_notes is distinct from old.review_notes then
    raise exception 'Protected application fields cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger active_member_applications_guard_update
  before update on public.active_member_applications
  for each row execute function private.guard_application_update();

-- -----------------------------------------------------------------------------
-- Profile lifecycle
-- -----------------------------------------------------------------------------

-- Create a profile whenever a Supabase Auth user is created. Users may request
-- student, faculty, staff or alumni at sign-up; they always start unverified.
-- active_member requires an approved application and active_alum requires a
-- verified paid subscription, so neither can be self-selected.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested text := new.raw_user_meta_data ->> 'account_type';
  v_type public.account_type := 'student';
begin
  if requested in ('student', 'faculty', 'staff', 'alumni') then
    v_type := requested::public.account_type;
  end if;

  insert into public.profiles (id, account_type, display_name)
  values (
    new.id,
    v_type,
    left(coalesce(new.raw_user_meta_data ->> 'display_name', ''), 80)
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Users can edit their own profile details, but never their own account type,
-- verification state or university once verified. Those change only through
-- privileged functions (University Admin RPCs, verification flows, service role).
create or replace function private.guard_profile_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Privileged paths: SECURITY DEFINER functions (which run as the owner role) and
  -- the service role. Ordinary clients run as `authenticated`.
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if new.account_type is distinct from old.account_type
     or new.verification_status is distinct from old.verification_status
     or new.verified_at is distinct from old.verified_at then
    raise exception 'account_type and verification can only be changed by an administrator'
      using errcode = '42501';
  end if;

  -- University can be chosen while unverified; it is locked after verification.
  if new.university_id is distinct from old.university_id
     and old.verification_status = 'verified' then
    raise exception 'university cannot be changed after verification' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger profiles_guard_update
  before update on public.profiles
  for each row execute function private.guard_profile_update();

-- Audit every change to roles / verification, whoever made it.
create or replace function private.audit_profile_privileged_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_type is distinct from old.account_type
     or new.verification_status is distinct from old.verification_status
     or new.university_id is distinct from old.university_id then
    perform private.write_audit(
      coalesce(new.university_id, old.university_id),
      'profile.privileged_change',
      'profiles',
      new.id::text,
      jsonb_build_object(
        'account_type', jsonb_build_object('from', old.account_type, 'to', new.account_type),
        'verification_status',
          jsonb_build_object('from', old.verification_status, 'to', new.verification_status),
        'university_id', jsonb_build_object('from', old.university_id, 'to', new.university_id)
      )
    );
  end if;
  return new;
end;
$$;

create trigger profiles_audit_privileged_change
  after update on public.profiles
  for each row execute function private.audit_profile_privileged_change();

-- Audit admin assignments and permission grants.
create or replace function private.audit_role_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action text;
begin
  if tg_op = 'INSERT' then
    v_action := 'role.granted';
  elsif new.revoked_at is not null and old.revoked_at is null then
    v_action := 'role.revoked';
  else
    v_action := 'role.updated';
  end if;
  perform private.write_audit(
    new.university_id,
    v_action,
    tg_table_name,
    new.id::text,
    to_jsonb(new)
  );
  return new;
end;
$$;

create trigger university_admins_audit
  after insert or update on public.university_admins
  for each row execute function private.audit_role_assignment();

create trigger user_permission_grants_audit
  after insert or update on public.user_permission_grants
  for each row execute function private.audit_role_assignment();

-- Only grantable permissions may be given to individuals, and only to verified
-- members of the same university.
create or replace function private.validate_permission_grant()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.permissions p where p.key = new.permission and p.grantable) then
    raise exception 'Permission % cannot be granted individually', new.permission
      using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles pr
    where pr.id = new.user_id
      and pr.university_id = new.university_id
      and pr.verification_status = 'verified'
  ) then
    raise exception 'Grants require a verified member of the same university'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger user_permission_grants_validate
  before insert or update on public.user_permission_grants
  for each row execute function private.validate_permission_grant();

-- -----------------------------------------------------------------------------
-- Privileged RPC: review an Active Member application
-- -----------------------------------------------------------------------------
create or replace function public.review_active_member_application(
  p_application_id uuid,
  p_approve boolean,
  p_notes text default null
)
returns public.active_member_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.active_member_applications;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_app
  from public.active_member_applications
  where id = p_application_id
  for update;

  if not found then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('applications.review_active_member', v_app.university_id) then
    raise exception 'Not authorized to review applications' using errcode = '42501';
  end if;
  if v_app.applicant_id = auth.uid() then
    raise exception 'You cannot review your own application' using errcode = '42501';
  end if;
  if v_app.status <> 'pending' then
    raise exception 'Application has already been %', v_app.status using errcode = '23514';
  end if;

  update public.active_member_applications
  set status = case when p_approve then 'approved'::public.application_status
                    else 'rejected'::public.application_status end,
      reviewer_id = auth.uid(),
      reviewed_at = now(),
      review_notes = left(p_notes, 2000)
  where id = p_application_id
  returning * into v_app;

  if p_approve then
    update public.profiles
    set account_type = 'active_member'
    where id = v_app.applicant_id
      and university_id = v_app.university_id
      and verification_status = 'verified';
    if not found then
      raise exception 'Applicant must be a verified member of this university'
        using errcode = '23514';
    end if;
  end if;

  perform private.write_audit(
    v_app.university_id,
    case when p_approve then 'application.approved' else 'application.rejected' end,
    'active_member_applications',
    v_app.id::text,
    jsonb_build_object('applicant_id', v_app.applicant_id)
  );

  return v_app;
end;
$$;

revoke all on function public.review_active_member_application(uuid, boolean, text) from public, anon;
grant execute on function public.review_active_member_application(uuid, boolean, text) to authenticated;
