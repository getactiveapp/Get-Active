-- =============================================================================
-- 2700: Phase 6 — creator analytics (spec §12 "Track attendance, analytics, and
-- engagement", §14, §43). Aggregate counts only: no names, no locations, no
-- per-person rows (§43 "Analytics must respect privacy and user permissions").
-- University-wide dashboards are Phase 10.
--
--   * public.organization_analytics(org): for the organization's managers
--     (with analytics.view_own_events) and University Admins.
--   * public.my_event_analytics(): for any creator, across events they created.
--
-- Event rows: registrations (going_count), verified / pending check-ins, and
-- show-up rate for ended events (verified check-ins ÷ registrations).
-- =============================================================================

create or replace function private.event_stats_json(p_event_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ev as (
    select e.* from public.events e where e.id = any(p_event_ids) and e.status <> 'draft'
  ),
  att as (
    select a.event_id,
           count(*) filter (where a.status = 'verified') as verified,
           count(*) filter (where a.status = 'pending') as pending
    from public.event_attendance a
    where a.event_id = any(p_event_ids)
    group by a.event_id
  ),
  rows as (
    select ev.id, ev.title, ev.starts_at, ev.ends_at, ev.status, ev.capacity, ev.going_count,
           coalesce(att.verified, 0) as checked_in, coalesce(att.pending, 0) as pending,
           ev.ends_at <= now() as ended
    from ev left join att on att.event_id = ev.id
  )
  select jsonb_build_object(
    'events_published', (select count(*) from rows where status = 'published'),
    'events_upcoming', (select count(*) from rows where status = 'published' and not ended),
    'events_past', (select count(*) from rows where status = 'published' and ended),
    'events_cancelled', (select count(*) from rows where status = 'cancelled'),
    'registrations', coalesce((select sum(going_count) from rows where status = 'published'), 0),
    'check_ins', coalesce((select sum(checked_in) from rows where status = 'published'), 0),
    'pending_check_ins', coalesce((select sum(pending) from rows where status = 'published'), 0),
    'past_registrations', coalesce((select sum(going_count) from rows where status = 'published' and ended), 0),
    'past_check_ins', coalesce((select sum(checked_in) from rows where status = 'published' and ended), 0),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', id, 'title', title, 'starts_at', starts_at, 'status', status,
               'ended', ended, 'capacity', capacity, 'registrations', going_count,
               'check_ins', checked_in, 'pending_check_ins', pending)
             order by starts_at desc)
      from rows), '[]'::jsonb)
  );
$$;

revoke all on function private.event_stats_json(uuid[]) from public;

create or replace function public.organization_analytics(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org public.organizations;
  v_events uuid[];
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_org from public.organizations where id = p_organization_id;
  if not found
     or not private.can_manage_org(p_organization_id)
     or not (private.has_permission('analytics.view_own_events', v_org.university_id)
             or private.is_university_admin(v_org.university_id)) then
    raise exception 'Only the organization''s managers can see its analytics' using errcode = '42501';
  end if;

  select coalesce(array_agg(e.id), '{}') into v_events
  from public.events e where e.organization_id = v_org.id;

  return private.analytics_with_hype_man_tips(private.event_stats_json(v_events) || jsonb_build_object(
    'organization_id', v_org.id,
    'posts', (select count(*) from public.posts p where p.organization_id = v_org.id),
    'posts_30d', (select count(*) from public.posts p
                  where p.organization_id = v_org.id and p.created_at > now() - interval '30 days')
  ));
end;
$$;

create or replace function public.my_event_analytics()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
  v_events uuid[];
begin
  if auth.uid() is null or not private.has_permission('analytics.view_own_events', v_university) then
    raise exception 'Event analytics are for event creators' using errcode = '42501';
  end if;
  select coalesce(array_agg(e.id), '{}') into v_events
  from public.events e where e.created_by = auth.uid() and e.university_id = v_university;

  return private.analytics_with_hype_man_tips(private.event_stats_json(v_events) || jsonb_build_object(
    'posts', (select count(*) from public.posts p where p.author_id = auth.uid()),
    'posts_30d', (select count(*) from public.posts p
                  where p.author_id = auth.uid() and p.created_at > now() - interval '30 days')
  ));
end;
$$;

revoke all on function public.organization_analytics(uuid) from public, anon;
revoke all on function public.my_event_analytics() from public, anon;
grant execute on function public.organization_analytics(uuid) to authenticated;
grant execute on function public.my_event_analytics() to authenticated;


-- -----------------------------------------------------------------------------
-- HYPE MAN tips for hosts (rule-based).
--
-- HYPE MAN itself is Phase 8 and there is no AI service behind it yet (the
-- HYPE MAN screen is a placeholder), so these tips are computed in Postgres
-- from the host's own aggregate numbers only. Every tip quotes the numbers it
-- is based on. They are added to the analytics responses above, after the same
-- permission checks, so only hosts and managers who can see those analytics
-- get them. When Phase 8 adds a real AI service, it can replace this function.
-- -----------------------------------------------------------------------------
create or replace function private.hype_man_analytics_tips(p_stats jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_published   integer := coalesce((p_stats ->> 'events_published')::integer, 0);
  v_upcoming    integer := coalesce((p_stats ->> 'events_upcoming')::integer, 0);
  v_past        integer := coalesce((p_stats ->> 'events_past')::integer, 0);
  v_regs        integer := coalesce((p_stats ->> 'registrations')::integer, 0);
  v_pending     integer := coalesce((p_stats ->> 'pending_check_ins')::integer, 0);
  v_past_regs   integer := coalesce((p_stats ->> 'past_registrations')::integer, 0);
  v_past_checks integer := coalesce((p_stats ->> 'past_check_ins')::integer, 0);
  v_posts       integer := coalesce((p_stats ->> 'posts')::integer, 0);
  v_posts_30d   integer := coalesce((p_stats ->> 'posts_30d')::integer, 0);
  v_up_regs     integer;
  v_rate        integer;
  v_events_word text;
  v_tips        jsonb := '[]'::jsonb;
begin
  v_up_regs := greatest(v_regs - v_past_regs, 0);

  if v_published = 0 then
    v_tips := v_tips || jsonb_build_object(
      'topic', 'events',
      'tip', 'You haven’t published an event yet. Publish one so people can find it and tap I’m Going.');
  end if;

  v_events_word := case when v_upcoming = 1 then 'event has' else 'events have' end;

  -- Registrations for upcoming events.
  if v_upcoming > 0 then
    if v_up_regs = 0 then
      v_tips := v_tips || jsonb_build_object('topic', 'registrations', 'tip', format(
        'Your %s upcoming %s 0 people going so far. Post about %s and share the event link to get sign-ups.',
        v_upcoming, v_events_word, case when v_upcoming = 1 then 'it' else 'them' end));
    elsif v_up_regs < v_upcoming * 10 then
      v_tips := v_tips || jsonb_build_object('topic', 'registrations', 'tip', format(
        'Your %s upcoming %s %s going so far, under 10 per event. A post with the event linked, a few days before, helps more people sign up.',
        v_upcoming, v_events_word, v_up_regs));
    else
      v_tips := v_tips || jsonb_build_object('topic', 'registrations', 'tip', format(
        'Your %s upcoming %s %s going. Keep posting updates so they remember to come.',
        v_upcoming, v_events_word, v_up_regs));
    end if;
  end if;

  -- Show-up rate for past events.
  if v_past > 0 and v_past_regs > 0 then
    v_rate := round(least(v_past_checks, v_past_regs)::numeric * 100 / v_past_regs);
    if v_rate < 50 then
      v_tips := v_tips || jsonb_build_object('topic', 'show_up_rate', 'tip', format(
        'Only %s of the %s people going to your %s past %s checked in (%s%%). Post a reminder the day before, and make the I’m Here spot easy to find when people arrive.',
        v_past_checks, v_past_regs, v_past, case when v_past = 1 then 'event' else 'events' end, v_rate));
    elsif v_rate < 75 then
      v_tips := v_tips || jsonb_build_object('topic', 'show_up_rate', 'tip', format(
        '%s of the %s people going to your %s past %s checked in (%s%%). A reminder the day before can bring that closer to 75%%.',
        v_past_checks, v_past_regs, v_past, case when v_past = 1 then 'event' else 'events' end, v_rate));
    else
      v_tips := v_tips || jsonb_build_object('topic', 'show_up_rate', 'tip', format(
        '%s of the %s people going to your %s past %s checked in (%s%%). That’s a strong show-up rate; keep doing what you’re doing.',
        v_past_checks, v_past_regs, v_past, case when v_past = 1 then 'event' else 'events' end, v_rate));
    end if;
  elsif v_past > 0 then
    v_tips := v_tips || jsonb_build_object('topic', 'show_up_rate', 'tip', format(
      'Your %s past %s had nobody marked as going, so there’s no show-up rate yet. Encourage people to tap I’m Going before the event.',
      v_past, case when v_past = 1 then 'event' else 'events' end));
  end if;

  -- Check-ins waiting for review.
  if v_pending > 0 then
    v_tips := v_tips || jsonb_build_object('topic', 'check_ins', 'tip', format(
      '%s manual %s waiting for a University Admin to review. Your check-in count can go up once %s approved.',
      v_pending, case when v_pending = 1 then 'check-in is' else 'check-ins are' end,
      case when v_pending = 1 then 'it’s' else 'they’re' end));
  end if;

  -- Posting.
  if v_posts = 0 then
    v_tips := v_tips || jsonb_build_object('topic', 'posts', 'tip',
      'You haven’t posted yet. A short post that links your next event tells people what’s coming.');
  elsif v_posts_30d = 0 then
    v_tips := v_tips || jsonb_build_object('topic', 'posts', 'tip', format(
      'You’ve made %s %s, but none in the last 30 days. Post an update before your next event.',
      v_posts, case when v_posts = 1 then 'post' else 'posts' end));
  else
    v_tips := v_tips || jsonb_build_object('topic', 'posts', 'tip', format(
      'You posted %s %s in the last 30 days. Linking posts to your upcoming events helps people sign up.',
      v_posts_30d, case when v_posts_30d = 1 then 'time' else 'times' end));
  end if;

  return v_tips;
end;
$$;

revoke all on function private.hype_man_analytics_tips(jsonb) from public;
create or replace function private.analytics_with_hype_man_tips(p_stats jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select p_stats || jsonb_build_object('hype_man_tips', private.hype_man_analytics_tips(p_stats));
$$;

revoke all on function private.analytics_with_hype_man_tips(jsonb) from public;

