-- =============================================================================
-- 0700: Phase 2 — University Admin review of Faculty, Staff and Alumni
--       affiliations, and in-app account deletion (spec §15, §47, §55).
-- =============================================================================

alter table public.profiles
  add column verification_note text check (char_length(verification_note) <= 500);

comment on column public.profiles.verification_note is
  'Reviewer note shown to the user when an affiliation is rejected. Set only by review_affiliation().';

-- The user must not be able to write the reviewer note either.
create or replace function private.guard_profile_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if new.account_type is distinct from old.account_type
     or new.verification_status is distinct from old.verification_status
     or new.verified_at is distinct from old.verified_at
     or new.verification_note is distinct from old.verification_note then
    raise exception 'account_type and verification can only be changed by an administrator'
      using errcode = '42501';
  end if;

  if new.university_id is distinct from old.university_id
     and old.verification_status in ('pending', 'verified') then
    raise exception 'university cannot be changed after verification has started' using errcode = '42501';
  end if;

  if new.account_type in ('faculty', 'staff')
     and nullif(btrim(coalesce(new.job_title, '')), '') is null then
    raise exception 'Faculty and Staff accounts need a job title' using errcode = '23514';
  end if;

  if char_length(btrim(new.display_name)) < 2 then
    raise exception 'Display name must be at least 2 characters' using errcode = '23514';
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Pending affiliation queue for University Admins (users.manage). Returns the
-- account email, which the profiles table deliberately does not expose.
-- -----------------------------------------------------------------------------
create or replace function public.list_pending_affiliations()
returns table (
  user_id         uuid,
  email           text,
  email_confirmed boolean,
  display_name    text,
  account_type    public.account_type,
  job_title       text,
  graduation_year smallint,
  created_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('users.manage', v_university) then
    raise exception 'Not authorized to review accounts' using errcode = '42501';
  end if;

  return query
  select p.id, u.email::text, u.email_confirmed_at is not null, p.display_name, p.account_type,
         p.job_title, p.graduation_year, p.created_at
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.university_id = v_university
    and p.verification_status = 'pending'
  order by p.created_at;
end;
$$;

revoke all on function public.list_pending_affiliations() from public, anon;
grant execute on function public.list_pending_affiliations() to authenticated;

create or replace function public.review_affiliation(
  p_user_id uuid,
  p_approve boolean,
  p_note text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot review your own account' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('users.manage', v_profile.university_id) then
    raise exception 'Not authorized to review accounts' using errcode = '42501';
  end if;
  if v_profile.verification_status <> 'pending' then
    raise exception 'Only pending accounts can be reviewed (this one is %)', v_profile.verification_status
      using errcode = '23514';
  end if;
  if v_profile.account_type not in ('faculty', 'staff', 'alumni') then
    raise exception 'Only Faculty, Staff and Alumni affiliations are reviewed here' using errcode = '23514';
  end if;

  update public.profiles
  set verification_status = case when p_approve then 'verified'::public.verification_status
                                 else 'rejected'::public.verification_status end,
      verified_at = case when p_approve then now() else null end,
      verification_note = case when p_approve then null else left(nullif(btrim(p_note), ''), 500) end
  where id = p_user_id
  returning * into v_profile;

  perform private.write_audit(
    v_profile.university_id,
    case when p_approve then 'affiliation.approved' else 'affiliation.rejected' end,
    'profiles',
    v_profile.id::text,
    jsonb_build_object('account_type', v_profile.account_type, 'note', left(p_note, 500))
  );
  return v_profile;
end;
$$;

revoke all on function public.review_affiliation(uuid, boolean, text) from public, anon;
grant execute on function public.review_affiliation(uuid, boolean, text) to authenticated;

-- Applicant email for Active Member reviewers (contact_email is optional and
-- may differ from the account email).
create or replace function public.list_pending_active_member_applications()
returns table (
  application_id        uuid,
  applicant_id          uuid,
  applicant_name        text,
  applicant_email       text,
  applicant_type        public.account_type,
  organization_name     text,
  organization_category text,
  applicant_role_title  text,
  description           text,
  contact_email         text,
  created_at            timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('applications.review_active_member', v_university) then
    raise exception 'Not authorized to review applications' using errcode = '42501';
  end if;

  return query
  select a.id, a.applicant_id, p.display_name, u.email::text, p.account_type,
         a.organization_name, a.organization_category, a.applicant_role_title,
         a.description, a.contact_email::text, a.created_at
  from public.active_member_applications a
  join public.profiles p on p.id = a.applicant_id
  join auth.users u on u.id = a.applicant_id
  where a.university_id = v_university
    and a.status = 'pending'
    and a.applicant_id <> auth.uid()
  order by a.created_at;
end;
$$;

revoke all on function public.list_pending_active_member_applications() from public, anon;
grant execute on function public.list_pending_active_member_applications() to authenticated;

-- -----------------------------------------------------------------------------
-- Account deletion (App Store 5.1.1(v) / Google Play account deletion policy).
-- Deletes the caller's Auth user; profile, applications, grants and admin rows
-- cascade. Audit rows keep the event with actor set to null.
-- -----------------------------------------------------------------------------
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_university uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select university_id into v_university from public.profiles where id = v_uid;

  perform private.write_audit(v_university, 'account.deleted', 'profiles', v_uid::text, '{}'::jsonb);
  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
