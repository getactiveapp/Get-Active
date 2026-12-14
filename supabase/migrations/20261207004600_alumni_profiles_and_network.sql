-- =============================================================================
-- 4600: Phase 11 — Alumni profiles and the Alumni Network (spec §13 "Create an
-- alumni profile and associate with their university", §14 "Create an Active
-- Alum profile", §14 "Participate in enhanced alumni engagement").
--
--   * public.alumni_profiles: one optional row per Alumni / Active Alum account
--     with degree, major, city, industry, employer and position. Owners write
--     their own row; the database fills in the user and university.
--   * The Alumni Network is opt-in (show_in_network defaults to false). Only
--     verified Alumni / Active Alum of the same school, and University Admins of
--     that school, can browse it through public.alumni_network(). It never shows
--     email, phone, location or anything a member didn't type here, and there is
--     no follow / follower feature (Jalen, Dec 8 2026).
--   * Members who blocked each other don't see each other in the network.
--   * Deleting an account removes the row (cascade from profiles).
-- =============================================================================

create table public.alumni_profiles (
  user_id         uuid primary key references public.profiles (id) on delete cascade,
  university_id   uuid not null references public.universities (id) on delete cascade,
  degree          text check (char_length(degree) <= 80),
  major           text check (char_length(major) <= 80),
  current_city    text check (char_length(current_city) <= 80),
  industry        text check (industry in (
                    'arts_media', 'business_finance', 'education', 'engineering',
                    'government_military', 'healthcare', 'law', 'nonprofit_community',
                    'science_research', 'sports_recreation', 'technology', 'trades',
                    'student_grad_school', 'other')),
  employer        text check (char_length(employer) <= 120),
  position        text check (char_length(position) <= 120),
  show_in_network boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.alumni_profiles is
  'Phase 11 alumni profile details (optional). show_in_network is opt-in; the network is only '
  'readable through public.alumni_network() by verified alumni and admins of the same school.';

create index alumni_profiles_university_idx on public.alumni_profiles (university_id)
  where show_in_network;

create trigger alumni_profiles_set_updated_at
  before update on public.alumni_profiles
  for each row execute function private.set_updated_at();

-- Owner writes: the row always belongs to the signed-in member at their school,
-- and only Alumni / Active Alum accounts have one. Text is trimmed; blanks
-- become null.
create or replace function private.guard_alumni_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.profiles;
begin
  if (select current_setting('role', true)) = 'authenticated' then
    if tg_op = 'INSERT' then
      new.user_id := auth.uid();
    elsif new.user_id is distinct from old.user_id then
      raise exception 'That field can''t be changed' using errcode = '42501';
    end if;
  end if;

  select * into v_p from public.profiles p where p.id = new.user_id;
  if not found or v_p.account_type not in ('alumni', 'active_alum') then
    raise exception 'Only Alumni and Active Alum accounts have an alumni profile' using errcode = '42501';
  end if;
  if v_p.university_id is null then
    raise exception 'Choose your university first' using errcode = '23514';
  end if;
  new.university_id := v_p.university_id;

  new.degree       := nullif(btrim(coalesce(new.degree, '')), '');
  new.major        := nullif(btrim(coalesce(new.major, '')), '');
  new.current_city := nullif(btrim(coalesce(new.current_city, '')), '');
  new.employer     := nullif(btrim(coalesce(new.employer, '')), '');
  new.position     := nullif(btrim(coalesce(new.position, '')), '');
  return new;
end;
$$;
revoke all on function private.guard_alumni_profile() from public;

create trigger alumni_profiles_guard
  before insert or update on public.alumni_profiles
  for each row execute function private.guard_alumni_profile();

alter table public.alumni_profiles enable row level security;

revoke all on public.alumni_profiles from anon;
grant select, insert, update, delete on public.alumni_profiles to authenticated;

create policy alumni_profiles_select_own on public.alumni_profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy alumni_profiles_select_admin on public.alumni_profiles
  for select to authenticated using (private.has_permission('users.manage', university_id));
create policy alumni_profiles_insert_own on public.alumni_profiles
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy alumni_profiles_update_own on public.alumni_profiles
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy alumni_profiles_delete_own on public.alumni_profiles
  for delete to authenticated using (user_id = (select auth.uid()));

-- Can the signed-in member browse the Alumni Network of their school?
create or replace function private.can_view_alumni_network(p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_university_id is not null and (
    exists (select 1 from private.user_roles(auth.uid(), p_university_id) r(role)
            where r.role in ('alumni', 'active_alum', 'university_admin'))
  );
$$;
revoke all on function private.can_view_alumni_network(uuid) from public;
grant execute on function private.can_view_alumni_network(uuid) to authenticated, service_role;

-- The Alumni Network: opted-in, verified Alumni / Active Alum of the caller's
-- school. Search matches name, major, employer, position and city.
create or replace function public.alumni_network(
  p_search     text default null,
  p_class_year smallint default null,
  p_industry   text default null,
  p_limit      integer default 30,
  p_offset     integer default 0
)
returns table (
  user_id         uuid,
  display_name    text,
  avatar_path     text,
  account_type    public.account_type,
  graduation_year smallint,
  degree          text,
  major           text,
  current_city    text,
  industry        text,
  employer        text,
  "position"      text,
  is_me           boolean,
  total_count     bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if auth.uid() is null or not private.can_view_alumni_network(v_uni) then
    raise exception 'The Alumni Network is for verified alumni of this school' using errcode = '42501';
  end if;
  if v_search is not null and char_length(v_search) > 80 then
    raise exception 'Search is too long' using errcode = '22023';
  end if;
  return query
  with matches as (
    select p.id, p.display_name, p.avatar_path, p.account_type, p.graduation_year,
           a.degree, a.major, a.current_city, a.industry, a.employer, a.position
    from public.alumni_profiles a
    join public.profiles p on p.id = a.user_id
    where a.university_id = v_uni
      and a.show_in_network
      and p.university_id = v_uni
      and p.verification_status = 'verified'
      and p.account_type in ('alumni', 'active_alum')
      and not private.is_blocked_between(auth.uid(), p.id)
      and (p_class_year is null or p.graduation_year = p_class_year)
      and (p_industry is null or a.industry = p_industry)
      and (v_search is null or concat_ws(' ', p.display_name, a.major, a.employer, a.position,
                                         a.current_city, a.degree)
                               ilike '%' || replace(replace(v_search, '%', ''), '_', '') || '%')
  )
  select m.id, m.display_name, m.avatar_path, m.account_type, m.graduation_year, m.degree,
         m.major, m.current_city, m.industry, m.employer, m.position, m.id = auth.uid(),
         count(*) over ()
  from matches m
  order by m.graduation_year desc nulls last, m.display_name, m.id
  limit least(greatest(coalesce(p_limit, 30), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.alumni_network(text, smallint, text, integer, integer) from public, anon;
grant execute on function public.alumni_network(text, smallint, text, integer, integer) to authenticated;
