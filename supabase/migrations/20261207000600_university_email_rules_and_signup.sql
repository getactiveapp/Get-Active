-- =============================================================================
-- 0600: Phase 2 — launch university, per-university email rules, sign-up
--       validation and automatic institutional-email verification.
--
-- Spec §9-§15, §47. Rules enforced here (not only in the client):
--   * Student      : must sign up with the university's student address
--                    (Central State: <name>.csu@centralstate.edu). Verified
--                    automatically once Supabase Auth confirms the email.
--   * Faculty/Staff: must sign up with the university's employee address
--                    (plain @centralstate.edu, never a .csu student address)
--                    and a job title. Email confirmation moves them to
--                    'pending'; a University Admin confirms the affiliation.
--   * Alumni       : any email (graduates lose campus mail), graduation year
--                    required. Email confirmation moves them to 'pending';
--                    a University Admin confirms the affiliation.
--   * Active Member: cannot be chosen at sign-up; requires an approved
--                    application (review_active_member_application).
--   * Active Alum  : cannot be chosen at sign-up; requires a verified paid
--                    subscription (Stripe phase). No path grants it yet.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Launch university (real data, applied to every environment).
-- -----------------------------------------------------------------------------
insert into public.universities (name, short_name, slug, timezone, city, state, is_active)
values ('Central State University', 'CSU', 'central-state', 'America/New_York',
        'Wilberforce', 'OH', true)
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- Email rules replace the Phase 1 one-domain-per-row table, which could not
-- express "same domain, different local-part convention per account type".
-- That table was never populated or read by the app.
-- -----------------------------------------------------------------------------
drop table public.university_email_domains;

create table public.university_email_rules (
  id                    uuid primary key default gen_random_uuid(),
  university_id         uuid not null references public.universities (id) on delete cascade,
  account_type          public.account_type not null
                          check (account_type in ('student', 'faculty', 'staff')),
  domain                extensions.citext not null
                          check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  -- When set, the local part (before @) must end with this suffix, e.g. '.csu'.
  -- When null, the local part must NOT end with any suffix another rule uses on
  -- the same domain (so a student address can never pass as an employee one).
  required_local_suffix text check (required_local_suffix ~ '^[a-z0-9._+-]{1,20}$'),
  example               text not null check (char_length(example) between 3 and 120),
  created_at            timestamptz not null default now(),
  unique (university_id, account_type, domain)
);

create index university_email_rules_domain_idx on public.university_email_rules (domain);

comment on table public.university_email_rules is
  'Which email addresses may sign up as which account type at a university. '
  'Public so the sign-up screen can show and pre-check the rule.';

insert into public.university_email_rules (university_id, account_type, domain, required_local_suffix, example)
select u.id, r.account_type::public.account_type, 'centralstate.edu', r.suffix, r.example
from public.universities u
cross join (values
  ('student', '.csu', 'jdoe.csu@centralstate.edu'),
  ('faculty', null,   'jdoe@centralstate.edu'),
  ('staff',   null,   'jdoe@centralstate.edu')
) as r(account_type, suffix, example)
where u.slug = 'central-state'
on conflict do nothing;

alter table public.university_email_rules enable row level security;

create policy "Email rules of active universities are visible"
  on public.university_email_rules for select
  to anon, authenticated
  using (exists (select 1 from public.universities u where u.id = university_id and u.is_active));

create policy "University admins manage email rules"
  on public.university_email_rules for all
  to authenticated
  using ((select private.has_permission('university.manage_settings', university_id)))
  with check ((select private.has_permission('university.manage_settings', university_id)));

-- -----------------------------------------------------------------------------
-- Matching. Pure function of its inputs plus the (public) rules table, so it
-- runs as the caller (SECURITY INVOKER).
-- -----------------------------------------------------------------------------
create or replace function private.email_matches_rule(
  p_email text,
  p_university_id uuid,
  p_account_type public.account_type
)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_local  text;
  v_domain text;
  r        record;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+$' then
    return false;
  end if;
  v_local  := split_part(v_email, '@', 1);
  v_domain := split_part(v_email, '@', 2);

  for r in
    select er.required_local_suffix as suffix
    from public.university_email_rules er
    where er.university_id = p_university_id
      and er.account_type = p_account_type
      and er.domain = v_domain::extensions.citext
  loop
    if r.suffix is not null then
      if char_length(v_local) > char_length(r.suffix) and right(v_local, char_length(r.suffix)) = lower(r.suffix) then
        return true;
      end if;
    elsif not exists (
      select 1 from public.university_email_rules other
      where other.university_id = p_university_id
        and other.domain = v_domain::extensions.citext
        and other.required_local_suffix is not null
        and right(v_local, char_length(other.required_local_suffix)) = lower(other.required_local_suffix)
    ) then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

revoke all on function private.email_matches_rule(text, uuid, public.account_type) from public;

-- Sign-up pre-check for the client (gives a clear message before calling Auth).
-- The authoritative check is in private.handle_new_user().
create or replace function public.check_signup_email(
  p_university_id uuid,
  p_account_type public.account_type,
  p_email text
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when p_account_type = 'alumni' then lower(btrim(coalesce(p_email, ''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    when p_account_type in ('student', 'faculty', 'staff') then private.email_matches_rule(p_email, p_university_id, p_account_type)
    else false
  end;
$$;

grant usage on schema private to anon;
grant execute on function private.email_matches_rule(text, uuid, public.account_type) to anon, authenticated;
grant execute on function public.check_signup_email(uuid, public.account_type, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Affiliation evaluation: runs whenever the auth email or its confirmation
-- changes. Never upgrades past what the email proves.
-- -----------------------------------------------------------------------------
create or replace function private.evaluate_affiliation(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    record;
  v_profile public.profiles;
  v_next    public.verification_status;
  v_matches boolean;
begin
  select u.email, u.email_confirmed_at into v_user from auth.users u where u.id = p_user_id;
  select * into v_profile from public.profiles p where p.id = p_user_id for update;
  if not found or v_profile.university_id is null then
    return;
  end if;

  v_next := v_profile.verification_status;

  if v_profile.account_type in ('student', 'faculty', 'staff') then
    v_matches := private.email_matches_rule(v_user.email, v_profile.university_id, v_profile.account_type);
    if not v_matches then
      v_next := 'unverified';                       -- email no longer proves the affiliation
    elsif v_user.email_confirmed_at is null then
      v_next := case when v_profile.verification_status = 'verified' then 'verified' else 'unverified' end;
    elsif v_profile.account_type = 'student' then
      v_next := 'verified';                         -- confirmed student address
    elsif v_profile.verification_status = 'unverified' then
      v_next := 'pending';                          -- employee address confirmed; admin confirms role
    end if;
  elsif v_profile.account_type = 'alumni' then
    if v_user.email_confirmed_at is not null and v_profile.verification_status = 'unverified' then
      v_next := 'pending';
    end if;
  end if;
  -- active_member / active_alum: granted by privileged flows; email changes do
  -- not alter them automatically.

  if v_next is distinct from v_profile.verification_status then
    update public.profiles
    set verification_status = v_next,
        verified_at = case when v_next = 'verified' then now() else null end
    where id = p_user_id;
  end if;
end;
$$;

revoke all on function private.evaluate_affiliation(uuid) from public;

-- -----------------------------------------------------------------------------
-- Sign-up: validate the requested account and create the profile. Raising here
-- aborts the Auth sign-up, so a non-matching email can never create an account.
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta          jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  requested     text := meta ->> 'account_type';
  v_type        public.account_type;
  v_university  uuid;
  v_name        text := btrim(coalesce(meta ->> 'display_name', ''));
  v_job_title   text := nullif(btrim(coalesce(meta ->> 'job_title', '')), '');
  v_grad_text   text := nullif(btrim(coalesce(meta ->> 'graduation_year', '')), '');
  v_grad        smallint;
begin
  if requested is null or requested not in ('student', 'faculty', 'staff', 'alumni') then
    raise exception 'GA_SIGNUP: Choose Student, Faculty, Staff or Alumni. Active Member and Active Alum are earned after joining.'
      using errcode = '22023';
  end if;
  v_type := requested::public.account_type;

  begin
    v_university := (meta ->> 'university_id')::uuid;
  exception when invalid_text_representation then
    v_university := null;
  end;
  if v_university is null
     or not exists (select 1 from public.universities u where u.id = v_university and u.is_active) then
    raise exception 'GA_SIGNUP: Choose your university.' using errcode = '22023';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'GA_SIGNUP: Enter your name (2-80 characters).' using errcode = '22023';
  end if;

  if v_type in ('student', 'faculty', 'staff')
     and not private.email_matches_rule(new.email, v_university, v_type) then
    raise exception 'GA_SIGNUP: That email is not a % address for this university.', v_type
      using errcode = '22023';
  end if;

  if v_type in ('faculty', 'staff') and (v_job_title is null or char_length(v_job_title) > 120) then
    raise exception 'GA_SIGNUP: Faculty and Staff accounts need a job title.' using errcode = '22023';
  end if;

  if v_grad_text is not null then
    if v_grad_text !~ '^\d{4}$' or v_grad_text::int not between 1900 and 2100 then
      raise exception 'GA_SIGNUP: Enter a valid graduation year.' using errcode = '22023';
    end if;
    v_grad := v_grad_text::smallint;
  end if;
  if v_type = 'alumni' and v_grad is null then
    raise exception 'GA_SIGNUP: Alumni accounts need a graduation year.' using errcode = '22023';
  end if;

  insert into public.profiles (id, university_id, account_type, display_name, job_title, graduation_year)
  values (new.id, v_university, v_type, v_name,
          case when v_type in ('faculty', 'staff') then v_job_title end, v_grad);

  -- Users created already-confirmed (e.g. by an admin) are evaluated immediately.
  if new.email_confirmed_at is not null then
    perform private.evaluate_affiliation(new.id);
  end if;
  return new;
end;
$$;

create or replace function private.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.evaluate_affiliation(new.id);
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email, email_confirmed_at on auth.users
  for each row
  when (old.email is distinct from new.email or old.email_confirmed_at is distinct from new.email_confirmed_at)
  execute function private.handle_user_email_change();
