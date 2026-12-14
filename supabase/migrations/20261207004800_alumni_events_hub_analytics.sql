-- =============================================================================
-- 4800: Phase 11 — alumni events, the Alumni hub and alumni engagement analytics
-- (spec §13 "View applicable campus/community content and events", §14
-- "Participate in enhanced alumni engagement", §42 "Alumni and Active Alum",
-- §43 analytics must respect privacy).
--
--   * events.alumni_event / events.reunion_class_year: school hosts (University
--     Admins, Faculty, Staff, Active Alum — host_kind 'university', so alumni can
--     see the event) can mark an event as an alumni event (homecoming, reunions,
--     alumni panels) and optionally as a reunion for one class year. Active
--     Member events can't be alumni events because alumni can't see them.
--   * public.alumni_hub(): for verified Alumni / Active Alum (and admins):
--     upcoming alumni events at their school, how many alumni are in the
--     network, how many are from their class, and their Active Alum status.
--   * public.alumni_engagement_analytics(p_days): analytics.view_university.
--     Totals only; class-year rows with fewer than 5 members are grouped so no
--     one can be singled out.
--   * public.admin_alumni_memberships(): users.manage. Current Active Alum
--     members and memberships with source, dates and reason.
-- =============================================================================

alter table public.events
  add column alumni_event boolean not null default false,
  add column reunion_class_year smallint check (reunion_class_year between 1900 and 2100),
  add constraint events_reunion_needs_alumni check (reunion_class_year is null or alumni_event);

comment on column public.events.alumni_event is
  'Phase 11: an alumni event (homecoming, reunion, alumni panel). Only school events (host_kind university) can be.';
comment on column public.events.reunion_class_year is
  'Phase 11: optional class year this alumni event is a reunion for.';

create index events_alumni_upcoming_idx on public.events (university_id, starts_at)
  where alumni_event and status = 'published';

-- Runs after events_guard_write (trigger names fire in alphabetical order), so
-- host_kind is already set on insert.
create or replace function private.validate_alumni_event()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.alumni_event and new.host_kind <> 'university' then
    raise exception 'Only school events (University Admin, Faculty, Staff or Active Alum) can be alumni events'
      using errcode = '23514';
  end if;
  if new.reunion_class_year is not null
     and (tg_op = 'INSERT' or new.reunion_class_year is distinct from old.reunion_class_year)
     and new.reunion_class_year > extract(year from now())::int then
    raise exception 'A reunion class year can''t be in the future' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.validate_alumni_event() from public;

create trigger events_validate_alumni
  before insert or update of alumni_event, reunion_class_year on public.events
  for each row execute function private.validate_alumni_event();

-- -----------------------------------------------------------------------------
-- Alumni hub
-- -----------------------------------------------------------------------------
create or replace function public.alumni_hub()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_p      public.profiles;
  v_events jsonb;
  v_m      public.alumni_memberships;
begin
  if auth.uid() is null or not private.can_view_alumni_network(v_uni) then
    raise exception 'The Alumni hub is for verified alumni of this school' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = auth.uid();

  -- Alumni events are always school events (validate_alumni_event), which every
  -- account at the school can see; blocked hosts are left out.
  select coalesce(jsonb_agg(x order by x.starts_at), '[]'::jsonb) into v_events
  from (
    select e.id, e.title, e.starts_at, e.ends_at, e.location_name, e.host_name, e.image_path,
           e.going_count, e.reunion_class_year,
           (v_p.graduation_year is not null and e.reunion_class_year = v_p.graduation_year) as my_class
    from public.events e
    where e.university_id = v_uni
      and e.alumni_event
      and e.status = 'published'
      and e.host_kind = 'university'
      and e.ends_at > now()
      and not private.is_blocked_between(auth.uid(), e.created_by)
    order by e.starts_at
    limit 20
  ) x;

  select * into v_m from public.alumni_memberships m
  where m.user_id = auth.uid() and m.status = 'active' and (m.ends_at is null or m.ends_at > now())
  order by m.created_at desc limit 1;

  return jsonb_build_object(
    'account_type', v_p.account_type,
    'graduation_year', v_p.graduation_year,
    'in_network', exists (select 1 from public.alumni_profiles a
                          where a.user_id = auth.uid() and a.show_in_network),
    'has_alumni_profile', exists (select 1 from public.alumni_profiles a where a.user_id = auth.uid()),
    'network_count', (
      select count(*) from public.alumni_profiles a join public.profiles p on p.id = a.user_id
      where a.university_id = v_uni and a.show_in_network and p.university_id = v_uni
        and p.verification_status = 'verified' and p.account_type in ('alumni', 'active_alum')),
    'classmates_in_network', case when v_p.graduation_year is null then 0 else (
      select count(*) from public.alumni_profiles a join public.profiles p on p.id = a.user_id
      where a.university_id = v_uni and a.show_in_network and p.university_id = v_uni
        and p.verification_status = 'verified' and p.account_type in ('alumni', 'active_alum')
        and p.graduation_year = v_p.graduation_year and p.id <> auth.uid()) end,
    'membership', case when v_m.id is null then null else jsonb_build_object(
      'source', v_m.source, 'starts_at', v_m.starts_at, 'ends_at', v_m.ends_at) end,
    'upcoming_events', v_events
  );
end;
$$;
revoke all on function public.alumni_hub() from public, anon;
grant execute on function public.alumni_hub() to authenticated;

-- -----------------------------------------------------------------------------
-- Alumni engagement analytics (aggregate only)
-- -----------------------------------------------------------------------------
create or replace function public.alumni_engagement_analytics(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni   uuid := private.current_university_id();
  v_since timestamptz;
  v_days  integer := coalesce(p_days, 30);
begin
  if v_uni is null or not private.has_permission('analytics.view_university', v_uni) then
    raise exception 'You don''t have access to university analytics' using errcode = '42501';
  end if;
  if v_days not in (7, 30, 90, 365) then
    raise exception 'Choose 7, 30, 90 or 365 days' using errcode = '22023';
  end if;
  v_since := now() - make_interval(days => v_days);

  return jsonb_build_object(
    'days', v_days,
    'alumni', (select count(*) from public.profiles p where p.university_id = v_uni
               and p.verification_status = 'verified' and p.account_type = 'alumni'),
    'active_alum', (select count(*) from public.profiles p where p.university_id = v_uni
                    and p.verification_status = 'verified' and p.account_type = 'active_alum'),
    'awaiting_verification', (select count(*) from public.profiles p where p.university_id = v_uni
                              and p.verification_status = 'pending' and p.account_type = 'alumni'),
    'memberships_complimentary', (select count(*) from public.alumni_memberships m
      where m.university_id = v_uni and m.status = 'active' and m.source = 'complimentary'
        and (m.ends_at is null or m.ends_at > now())),
    'memberships_paid', (select count(*) from public.alumni_memberships m
      where m.university_id = v_uni and m.status = 'active' and m.source <> 'complimentary'
        and (m.ends_at is null or m.ends_at > now())),
    'in_network', (select count(*) from public.alumni_profiles a join public.profiles p on p.id = a.user_id
      where a.university_id = v_uni and a.show_in_network and p.verification_status = 'verified'
        and p.account_type in ('alumni', 'active_alum')),
    'active_in_period', (select count(distinct d.user_id) from private.member_activity_days d
      join public.profiles p on p.id = d.user_id
      where d.university_id = v_uni and d.day >= (v_since at time zone 'UTC')::date
        and p.account_type in ('alumni', 'active_alum')),
    'alumni_events', (select count(*) from public.events e where e.university_id = v_uni
      and e.alumni_event and e.status = 'published' and e.starts_at >= v_since and e.starts_at <= now() + interval '365 days'),
    'events_by_active_alum', (select count(*) from public.events e join public.profiles p on p.id = e.created_by
      where e.university_id = v_uni and e.status = 'published' and e.created_at >= v_since
        and p.account_type = 'active_alum'),
    'posts_by_active_alum', (select count(*) from public.posts po join public.profiles p on p.id = po.author_id
      where po.university_id = v_uni and po.created_at >= v_since and p.account_type = 'active_alum'),
    'alumni_registrations', (select count(*) from public.event_registrations r
      join public.profiles p on p.id = r.user_id
      where r.university_id = v_uni and r.created_at >= v_since and p.account_type in ('alumni', 'active_alum')),
    'alumni_check_ins', (select count(*) from public.event_attendance a
      join public.profiles p on p.id = a.user_id
      where a.university_id = v_uni and a.status = 'verified' and a.checked_in_at >= v_since
        and p.account_type in ('alumni', 'active_alum')),
    'by_decade', coalesce((
      select jsonb_agg(jsonb_build_object('decade', d.decade, 'members', d.members) order by d.decade desc)
      from (select (p.graduation_year / 10) * 10 as decade, count(*) as members
            from public.profiles p
            where p.university_id = v_uni and p.verification_status = 'verified'
              and p.account_type in ('alumni', 'active_alum') and p.graduation_year is not null
            group by 1 having count(*) >= 5) d), '[]'::jsonb),
    'by_decade_small_groups', (
      select coalesce(sum(c), 0) from (
        select count(*) as c from public.profiles p
        where p.university_id = v_uni and p.verification_status = 'verified'
          and p.account_type in ('alumni', 'active_alum')
        group by (p.graduation_year / 10) having count(*) < 5 or (p.graduation_year / 10) is null) s),
    'top_alumni_events', coalesce((
      select jsonb_agg(t order by t.going desc, t.starts_at desc)
      from (select e.id, e.title, e.starts_at, e.going_count as going,
                   (select count(*) from public.event_attendance a where a.event_id = e.id and a.status = 'verified') as check_ins
            from public.events e
            where e.university_id = v_uni and e.alumni_event and e.status = 'published' and e.starts_at >= v_since
            order by e.going_count desc, e.starts_at desc limit 5) t), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.alumni_engagement_analytics(integer) from public, anon;
grant execute on function public.alumni_engagement_analytics(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- Active Alum memberships for University Admins
-- -----------------------------------------------------------------------------
create or replace function public.admin_alumni_memberships(p_include_ended boolean default false)
returns table (
  id              uuid,
  user_id         uuid,
  display_name    text,
  graduation_year smallint,
  account_type    public.account_type,
  source          text,
  status          text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  reason          text,
  granted_by_name text,
  ended_at        timestamptz,
  end_reason      text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uni uuid := private.current_university_id();
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can see Active Alum memberships' using errcode = '42501';
  end if;
  return query
  select m.id, m.user_id, coalesce(nullif(p.display_name, ''), 'Member'), p.graduation_year, p.account_type,
         m.source, m.status, m.starts_at, m.ends_at, m.reason,
         (select coalesce(nullif(g.display_name, ''), 'Admin') from public.profiles g where g.id = m.granted_by),
         m.ended_at, m.end_reason
  from public.alumni_memberships m
  join public.profiles p on p.id = m.user_id
  where m.university_id = v_uni
    and (coalesce(p_include_ended, false)
         or (m.status = 'active' and (m.ends_at is null or m.ends_at > now())))
  order by (m.status = 'active') desc, m.created_at desc
  limit 200;
end;
$$;
revoke all on function public.admin_alumni_memberships(boolean) from public, anon;
grant execute on function public.admin_alumni_memberships(boolean) to authenticated;
