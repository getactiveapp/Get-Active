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

  return private.event_stats_json(v_events) || jsonb_build_object(
    'organization_id', v_org.id,
    'followers', v_org.follower_count,
    'new_followers_30d', (select count(*) from public.organization_followers f
                          where f.organization_id = v_org.id and f.created_at > now() - interval '30 days'),
    'posts', (select count(*) from public.posts p where p.organization_id = v_org.id),
    'posts_30d', (select count(*) from public.posts p
                  where p.organization_id = v_org.id and p.created_at > now() - interval '30 days')
  );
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

  return private.event_stats_json(v_events) || jsonb_build_object(
    'posts', (select count(*) from public.posts p where p.author_id = auth.uid()),
    'posts_30d', (select count(*) from public.posts p
                  where p.author_id = auth.uid() and p.created_at > now() - interval '30 days')
  );
end;
$$;

revoke all on function public.organization_analytics(uuid) from public, anon;
revoke all on function public.my_event_analytics() from public, anon;
grant execute on function public.organization_analytics(uuid) to authenticated;
grant execute on function public.my_event_analytics() to authenticated;
