-- =============================================================================
-- 4100: Phase 10 — activity days, university-wide analytics and the dashboard
-- overview (spec §10 "university-wide analytics", §15, §42, §43).
--
--   * private.member_activity_days  one row per member per local day they opened
--     the app. No time of day, no location, no device. Kept 400 days.
--   * public.record_activity()      called by the app when it comes to the
--     foreground; idempotent for the day.
--   * public.university_analytics(p_days)  analytics.view_university (Faculty and
--     University Admins by default; grantable to Staff). Aggregate counts only:
--     no names, no per-person rows, no locations (§43 "Analytics must respect
--     privacy and user permissions").
--   * public.dashboard_overview()   what the Dashboard tab shows: each queue count
--     is returned only when the caller holds that queue's permission (else null).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Activity days ("Active users", §43)
-- -----------------------------------------------------------------------------
create table private.member_activity_days (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  day           date not null,
  primary key (user_id, day)
);
create index member_activity_days_university_day_idx
  on private.member_activity_days (university_id, day);

comment on table private.member_activity_days is
  'One row per member per campus-local day the app was opened. Used only for aggregate active-user '
  'counts. No time, location or device is stored. Rows older than 400 days are purged daily.';

revoke all on private.member_activity_days from public, anon, authenticated;

create or replace function public.record_activity()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.member_activity_days (user_id, university_id, day)
  select p.id, p.university_id, (now() at time zone u.timezone)::date
  from public.profiles p
  join public.universities u on u.id = p.university_id
  where p.id = auth.uid()
    and p.verification_status = 'verified'
  on conflict do nothing;
$$;

revoke all on function public.record_activity() from public, anon;
grant execute on function public.record_activity() to authenticated;

create or replace function private.purge_member_activity_days()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from private.member_activity_days where day < current_date - 400;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function private.purge_member_activity_days() from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'get-active-activity-retention';
    perform cron.schedule('get-active-activity-retention', '17 7 * * *',
      'select private.purge_member_activity_days()');
  else
    raise notice 'pg_cron not available here; activity retention is not scheduled';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- University-wide analytics
-- -----------------------------------------------------------------------------
create or replace function public.university_analytics(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni      uuid := private.current_university_id();
  v_tz       text;
  v_today    date;
  v_from     date;
  v_from_ts  timestamptz;
  v_monthly  boolean := p_days = 365;
  v_students bigint;
  v_members  bigint;
  v_result   jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if v_uni is null or not private.has_permission('analytics.view_university', v_uni) then
    raise exception 'Only Faculty and University Admins can see university analytics'
      using errcode = '42501';
  end if;
  if p_days is null or p_days not in (7, 30, 90, 365) then
    raise exception 'Choose 7, 30, 90 or 365 days' using errcode = '22023';
  end if;

  select u.timezone into v_tz from public.universities u where u.id = v_uni;
  v_today   := (now() at time zone v_tz)::date;
  v_from    := v_today - (p_days - 1);
  v_from_ts := v_from::timestamp at time zone v_tz;

  select count(*) filter (where p.account_type in ('student', 'active_member')), count(*)
    into v_students, v_members
  from public.profiles p
  where p.university_id = v_uni and p.verification_status = 'verified';

  with
  ev as (
    select e.id, e.title, e.starts_at, e.ends_at, e.status, e.going_count, e.organization_id,
           e.host_name, e.created_at, e.ends_at <= now() as ended
    from public.events e
    where e.university_id = v_uni and e.status in ('published', 'cancelled')
  ),
  att as (
    select a.event_id, a.user_id, a.status, a.checked_in_at
    from public.event_attendance a
    where a.university_id = v_uni
  ),
  reg as (
    select r.event_id, r.user_id, r.created_at
    from public.event_registrations r
    where r.university_id = v_uni
  ),
  students as (
    select p.id from public.profiles p
    where p.university_id = v_uni and p.verification_status = 'verified'
      and p.account_type in ('student', 'active_member')
  ),
  act as (
    select d.user_id, d.day from private.member_activity_days d where d.university_id = v_uni
  ),
  likes as (
    select l.event_id, l.created_at
    from public.event_likes l join ev on ev.id = l.event_id
  ),
  buckets as (
    select g.i,
           case when v_monthly then (date_trunc('month', v_today) - make_interval(months => 11 - g.i))::date
                else v_today - (7 * (12 - g.i)) + 1 end as b_from,
           case when v_monthly then (date_trunc('month', v_today) - make_interval(months => 10 - g.i))::date
                else v_today - (7 * (11 - g.i)) + 1 end as b_to
    from generate_series(0, 11) as g(i)
  )
  select jsonb_build_object(
    'period_days', p_days,
    'from', v_from,
    'to', v_today,
    'time_zone', v_tz,
    'members', jsonb_build_object(
      'total', v_members,
      'by_type', coalesce((
        select jsonb_object_agg(t.account_type, t.n) from (
          select p.account_type, count(*) as n from public.profiles p
          where p.university_id = v_uni and p.verification_status = 'verified'
          group by p.account_type) t), '{}'::jsonb),
      'university_admins', (select count(*) from public.university_admins ua
                            where ua.university_id = v_uni and ua.revoked_at is null),
      'new_in_period', (select count(*) from public.profiles p
                        where p.university_id = v_uni and p.verification_status = 'verified'
                          and p.created_at >= v_from_ts),
      'pending_verification', (select count(*) from public.profiles p
                               where p.university_id = v_uni and p.verification_status = 'pending')
    ),
    'active_users', jsonb_build_object(
      'today', (select count(distinct user_id) from act where day = v_today),
      'last_7_days', (select count(distinct user_id) from act where day > v_today - 7),
      'last_30_days', (select count(distinct user_id) from act where day > v_today - 30),
      'in_period', (select count(distinct user_id) from act where day >= v_from)
    ),
    'events', jsonb_build_object(
      'held_in_period', (select count(*) from ev where status = 'published'
                         and starts_at >= v_from_ts and starts_at <= now()),
      'upcoming', (select count(*) from ev where status = 'published' and starts_at > now()),
      'cancelled_in_period', (select count(*) from ev where status = 'cancelled'
                              and starts_at >= v_from_ts),
      'registrations_in_period', (select count(*) from reg where created_at >= v_from_ts),
      'check_ins_in_period', (select count(*) from att where status = 'verified'
                              and checked_in_at >= v_from_ts),
      'pending_check_ins', (select count(*) from att where status = 'pending'),
      'likes_in_period', (select count(*) from likes where created_at >= v_from_ts),
      'ended_registrations', coalesce((select sum(going_count) from ev where status = 'published'
                                       and ended and ends_at >= v_from_ts), 0),
      'ended_check_ins', (select count(*) from att join ev on ev.id = att.event_id
                          where att.status = 'verified' and ev.status = 'published'
                            and ev.ended and ev.ends_at >= v_from_ts)
    ),
    'participation', jsonb_build_object(
      'students', v_students,
      'registered', (select count(distinct reg.user_id) from reg join students s on s.id = reg.user_id
                     where reg.created_at >= v_from_ts),
      'checked_in', (select count(distinct att.user_id) from att join students s on s.id = att.user_id
                     where att.status = 'verified' and att.checked_in_at >= v_from_ts)
    ),
    'popular_events', coalesce((
      select jsonb_agg(x order by x.registrations desc, x.check_ins desc, x.starts_at) from (
        select ev.id, ev.title, ev.starts_at, ev.ended, ev.host_name,
               ev.going_count as registrations,
               (select count(*) from att where att.event_id = ev.id and att.status = 'verified') as check_ins,
               (select count(*) from likes where likes.event_id = ev.id) as likes
        from ev
        where ev.status = 'published' and ev.starts_at >= v_from_ts
        order by ev.going_count desc, ev.starts_at
        limit 5) x), '[]'::jsonb),
    'organizations', jsonb_build_object(
      'active', (select count(*) from public.organizations o
                 where o.university_id = v_uni and o.status = 'active'),
      'top', coalesce((
        select jsonb_agg(y order by y.check_ins desc, y.registrations desc, y.name) from (
        select x.* from (
          select o.id, o.name, o.category,
                 (select count(*) from ev where ev.organization_id = o.id and ev.status = 'published'
                    and ev.starts_at >= v_from_ts) as events,
                 coalesce((select sum(ev.going_count) from ev where ev.organization_id = o.id
                    and ev.status = 'published' and ev.starts_at >= v_from_ts), 0) as registrations,
                 (select count(*) from att join ev on ev.id = att.event_id
                    where ev.organization_id = o.id and att.status = 'verified'
                      and att.checked_in_at >= v_from_ts) as check_ins,
                 (select count(*) from public.posts po where po.organization_id = o.id
                    and po.created_at >= v_from_ts) as posts
          from public.organizations o
          where o.university_id = v_uni and o.status = 'active'
        ) x
        where x.events > 0 or x.posts > 0
        order by x.check_ins desc, x.registrations desc, x.name
        limit 5) y), '[]'::jsonb)
    ),
    'posts', jsonb_build_object(
      'created_in_period', (select count(*) from public.posts po
                            where po.university_id = v_uni and po.created_at >= v_from_ts),
      'posters_in_period', (select count(distinct po.author_id) from public.posts po
                            where po.university_id = v_uni and po.created_at >= v_from_ts),
      'likes_in_period', (select count(*) from public.post_likes pl
                          join public.posts po on po.id = pl.post_id
                          where po.university_id = v_uni and pl.created_at >= v_from_ts),
      'shares_in_period', (select count(*) from public.post_shares ps
                           where ps.university_id = v_uni and ps.created_at >= v_from_ts)
    ),
    'campus_activity', jsonb_build_object(
      'events_created', (select count(*) from public.events e
                         where e.university_id = v_uni and e.created_at >= v_from_ts),
      'yard_listings_published', (select count(*) from public.yard_listings yl
                                  where yl.university_id = v_uni and yl.published_at >= v_from_ts),
      'yard_exchanges_completed', (select count(*) from public.yard_offers yo
                                   where yo.university_id = v_uni and yo.status = 'completed'
                                     and yo.closed_at >= v_from_ts),
      'hype_man_questions', (select count(*) from public.hype_man_requests hr
                             where hr.university_id = v_uni and hr.status = 'answered'
                               and hr.created_at >= v_from_ts)
    ),
    'trends', jsonb_build_object(
      'bucket', case when v_monthly then 'month' else 'week' end,
      'points', (
        select jsonb_agg(jsonb_build_object(
                 'from', b.b_from,
                 'to', b.b_to - 1,
                 'active_users', (select count(distinct act.user_id) from act
                                  where act.day >= b.b_from and act.day < b.b_to),
                 'registrations', (select count(*) from reg
                                   where (reg.created_at at time zone v_tz)::date >= b.b_from
                                     and (reg.created_at at time zone v_tz)::date < b.b_to),
                 'check_ins', (select count(*) from att where att.status = 'verified'
                                and (att.checked_in_at at time zone v_tz)::date >= b.b_from
                                and (att.checked_in_at at time zone v_tz)::date < b.b_to),
                 'posts', (select count(*) from public.posts po where po.university_id = v_uni
                            and (po.created_at at time zone v_tz)::date >= b.b_from
                            and (po.created_at at time zone v_tz)::date < b.b_to),
                 'yard_listings', (select count(*) from public.yard_listings yl
                                   where yl.university_id = v_uni
                                     and (yl.published_at at time zone v_tz)::date >= b.b_from
                                     and (yl.published_at at time zone v_tz)::date < b.b_to))
               order by b.i)
        from buckets b)
    )
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.university_analytics(integer) from public, anon;
grant execute on function public.university_analytics(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- Dashboard overview: role flags, own-event counts and permission-gated queues
-- -----------------------------------------------------------------------------
create or replace function public.dashboard_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_uni   uuid := private.current_university_id();
  v_admin boolean;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if v_uni is null or not exists (
    select 1 from public.profiles p where p.id = v_uid and p.verification_status = 'verified'
  ) then
    raise exception 'Your account isn''t verified yet' using errcode = '42501';
  end if;
  v_admin := private.is_university_admin(v_uni);

  return jsonb_build_object(
    'is_university_admin', v_admin,
    'university_analytics', private.has_permission('analytics.view_university', v_uni),
    'my_events', case when private.has_permission('events.create', v_uni) then jsonb_build_object(
        'upcoming', (select count(*) from public.events e where e.created_by = v_uid
                     and e.status = 'published' and e.ends_at > now()),
        'drafts', (select count(*) from public.events e where e.created_by = v_uid
                   and e.status = 'draft'),
        'going_upcoming', coalesce((select sum(e.going_count) from public.events e
                   where e.created_by = v_uid and e.status = 'published' and e.ends_at > now()), 0),
        'check_ins_30d', (select count(*) from public.event_attendance a
                   join public.events e on e.id = a.event_id
                   where e.created_by = v_uid and a.status = 'verified'
                     and a.checked_in_at > now() - interval '30 days'))
      end,
    'queues', jsonb_build_object(
      'pending_accounts', case when private.has_permission('users.manage', v_uni) then
          (select count(*) from public.profiles p where p.university_id = v_uni
           and p.verification_status = 'pending'
           and p.account_type in ('faculty', 'staff', 'alumni')) end,
      'active_member_applications',
        case when private.has_permission('applications.review_active_member', v_uni) then
          (select count(*) from public.active_member_applications a
           where a.university_id = v_uni and a.status = 'pending') end,
      'content_reports', case when private.can_moderate_reports(v_uni) then
          (select count(distinct coalesce(r.post_id::text, 'u:' || r.reported_user_id::text))
           from public.content_reports r where r.university_id = v_uni and r.status = 'open') end,
      'yard_review', case when private.yard_can_moderate(v_uni) then
          (select count(*) from public.yard_listings l
           where l.university_id = v_uni and l.status <> 'removed'
             and (l.status = 'pending_review' or exists (
               select 1 from public.yard_reports r
               where r.listing_id = l.id and r.status = 'open'))) end,
      'yard_restrictions', case when private.yard_can_moderate(v_uni) then
          (select count(*) from public.yard_restrictions r
           where r.university_id = v_uni and r.lifted_at is null
             and (r.ends_at is null or r.ends_at > now())) end,
      'manual_check_ins', case when v_admin then
          (select count(*) from public.event_attendance a
           where a.university_id = v_uni and a.status = 'pending' and a.method = 'manual') end,
      'organization_contacts', case when v_admin then
          (select count(*) from public.organization_contacts c
           where c.university_id = v_uni and c.status = 'pending') end
    )
  );
end;
$$;

revoke all on function public.dashboard_overview() from public, anon;
grant execute on function public.dashboard_overview() to authenticated;
