-- =============================================================================
-- 1400: Phase 4 follow-up (Jalen's answers, Dec 7 2026).
--
--   * Alumni visibility. Alumni and Active Alum accounts see school events only:
--     events created by a University Admin, Faculty or Staff. Events created by
--     Active Members (organizations, promoters) or anyone else with creator access
--     (Active Alum, students with an individual grant) are member events and are
--     hidden from alumni. Students, Faculty and Staff see both kinds as before.
--     The kind is fixed when the event is created (events.host_kind), so an
--     event can't change audience later.
--   * Ticket links. No in-app payments: hosts may add an https link to an outside
--     ticketing platform (Posh, Eventbrite, ...).
--
-- Enforced in RLS (events, event images, registration lock), campus search,
-- and the notification triggers; search_events / recommended_events are
-- SECURITY INVOKER and inherit the events policy.
-- =============================================================================

create type public.event_host_kind as enum ('university', 'member');

alter table public.events
  add column host_kind public.event_host_kind not null default 'member',
  add column ticket_url text,
  add constraint events_ticket_url_https check (
    ticket_url is null or (
      char_length(ticket_url) <= 500
      and ticket_url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'
    )
  );

comment on column public.events.host_kind is
  'university = created by a University Admin, Faculty or Staff (visible to alumni); member = everyone else (hidden from alumni). Set by the database at creation.';
comment on column public.events.ticket_url is
  'Optional https link to buy tickets on an outside platform. Get Active does not sell tickets.';

-- Was this user a school host (University Admin, Faculty or Staff) at the university?
create or replace function private.is_school_host(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.user_roles(p_user_id, p_university_id) r(role)
    where r.role in ('faculty', 'staff', 'university_admin')
  );
$$;

revoke all on function private.is_school_host(uuid, uuid) from public;
grant execute on function private.is_school_host(uuid, uuid) to authenticated;

create or replace function private.is_university_admin_user(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.university_admins ua
    where ua.user_id = p_user_id and ua.university_id = p_university_id and ua.revoked_at is null
  );
$$;

-- Does this user see member events? Everyone except alumni accounts; a
-- University Admin at the university always does.
create or replace function private.user_sees_member_events(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
           select 1 from public.profiles p
           where p.id = p_user_id and p.account_type in ('alumni', 'active_alum'))
      or private.is_university_admin_user(p_user_id, p_university_id);
$$;

-- Signed-in viewer variant (no row arguments, so RLS evaluates it once per query).
create or replace function private.viewer_sees_member_events()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and private.user_sees_member_events(auth.uid(), private.current_university_id());
$$;

-- Full audience check for a specific user and event (used for notifications).
create or replace function private.event_audience_allows(
  p_user_id uuid, p_university_id uuid, p_host_kind public.event_host_kind, p_created_by uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_host_kind = 'university'
      or p_created_by is not distinct from p_user_id
      or private.user_sees_member_events(p_user_id, p_university_id);
$$;

revoke all on function private.is_university_admin_user(uuid, uuid) from public;
revoke all on function private.user_sees_member_events(uuid, uuid) from public;
revoke all on function private.viewer_sees_member_events() from public;
revoke all on function private.event_audience_allows(uuid, uuid, public.event_host_kind, uuid) from public;
grant execute on function private.viewer_sees_member_events() to authenticated;

-- Backfill (no-op on an empty database).
update public.events e
   set host_kind = case when private.is_school_host(e.created_by, e.university_id)
                        then 'university'::public.event_host_kind else 'member' end;

-- -----------------------------------------------------------------------------
-- Write rules: same as 1100 plus host_kind (set at insert, immutable) and the
-- ticket link (trimmed; must be https).
-- -----------------------------------------------------------------------------
create or replace function private.guard_event_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_recent integer;
  v_bad_tag text;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.going_count := 0;
    new.cancelled_at := null;
    new.cancellation_reason := null;
    if new.status = 'cancelled' then
      raise exception 'A new event can''t start out cancelled' using errcode = '23514';
    end if;
    -- §44 rate limiting.
    select count(*) into v_recent from public.events
    where created_by = auth.uid() and created_at > now() - interval '1 day';
    if v_recent >= 20 then
      raise exception 'You can create up to 20 events a day' using errcode = '54000';
    end if;
    new.host_name := coalesce(private.event_host_name(auth.uid()), '');
    new.host_kind := case when private.is_school_host(auth.uid(), new.university_id)
                          then 'university'::public.event_host_kind else 'member' end;
  else
    if new.created_by is distinct from old.created_by
       or new.university_id is distinct from old.university_id
       or new.going_count is distinct from old.going_count
       or new.host_name is distinct from old.host_name
       or new.host_kind is distinct from old.host_kind
       or new.created_at is distinct from old.created_at
       or new.published_at is distinct from old.published_at
       or new.cancelled_at is distinct from old.cancelled_at then
      raise exception 'That event field can''t be changed' using errcode = '42501';
    end if;
    if old.status = 'cancelled' then
      raise exception 'Cancelled events can''t be edited' using errcode = '23514';
    end if;
    if old.ends_at <= now() then
      raise exception 'This event has ended and can''t be edited' using errcode = '23514';
    end if;
    if old.status = 'published' and new.status = 'draft' then
      raise exception 'A published event can''t go back to draft. Cancel it instead.'
        using errcode = '23514';
    end if;
    if new.status = 'cancelled' then
      new.cancelled_at := now();
    else
      new.cancellation_reason := null;
    end if;
    if new.capacity is not null and new.capacity < old.going_count then
      raise exception 'Capacity can''t be lower than the % people already going', old.going_count
        using errcode = '23514';
    end if;
  end if;

  if new.status = 'published' and (tg_op = 'INSERT' or old.status = 'draft') then
    new.published_at := now();
  end if;

  -- Times must be in the future when an event is published or rescheduled.
  if new.status <> 'cancelled'
     and (tg_op = 'INSERT' or new.starts_at is distinct from old.starts_at
          or (old.status = 'draft' and new.status = 'published'))
     and new.starts_at < now() - interval '5 minutes' then
    raise exception 'The start time has to be in the future' using errcode = '23514';
  end if;

  new.title := btrim(new.title);
  new.location_name := btrim(new.location_name);
  new.location_address := nullif(btrim(coalesce(new.location_address, '')), '');
  new.ticket_url := nullif(btrim(coalesce(new.ticket_url, '')), '');
  if new.ticket_url is not null and (
       char_length(new.ticket_url) > 500
       or new.ticket_url !~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$') then
    raise exception 'Ticket links must be a full https:// web address (up to 500 characters)'
      using errcode = '23514';
  end if;

  select t into v_bad_tag from unnest(new.tags) t
  where not exists (select 1 from public.interests i where i.key = t) limit 1;
  if v_bad_tag is not null then
    raise exception 'Unknown event tag: %', v_bad_tag using errcode = '23514';
  end if;
  if cardinality(new.tags) <> (select count(distinct t) from unnest(new.tags) t) then
    raise exception 'Event tags must be different' using errcode = '23514';
  end if;

  if new.image_path is not null
     and new.image_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
    raise exception 'Event images must be uploaded to the event''s own folder' using errcode = '23514';
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Visibility
-- -----------------------------------------------------------------------------
drop policy "Members see published events at their university" on public.events;
create policy "Members see published events at their university"
  on public.events for select to authenticated
  using (
    (status <> 'draft'
     and (select private.has_permission('events.view', university_id))
     and (host_kind = 'university' or (select private.viewer_sees_member_events())))
    or created_by = (select auth.uid())
    or (select private.has_permission('events.manage_any', university_id))
  );

-- Registration only finds events the caller may see (same audience rule).
create or replace function private.lock_event_for_registration(p_event_id uuid)
returns public.events
language sql
security definer
set search_path = ''
as $$
  select e.* from public.events e
  where e.id = p_event_id
    and e.status <> 'draft'
    and private.has_permission('events.view', e.university_id)
    and (e.host_kind = 'university' or e.created_by = auth.uid()
         or private.viewer_sees_member_events())
  for update;
$$;

create or replace function private.can_view_event_folder(p_university text, p_event text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id::text = p_event and e.university_id::text = p_university
      and ((e.status <> 'draft' and private.has_permission('events.view', e.university_id)
            and (e.host_kind = 'university' or private.viewer_sees_member_events()))
           or private.can_manage_event(e.created_by, e.university_id))
  );
$$;

-- Recommendations: rewritten to select e.* so new event columns flow through.
create or replace function public.recommended_events(p_limit integer default 10)
returns setof public.events
language sql
stable
security invoker
set search_path = ''
as $$
  with my_interests as (
    select pi.interest_key, i.category
    from public.profile_interests pi join public.interests i on i.key = pi.interest_key
    where pi.user_id = (select auth.uid())
  ),
  my_history as (
    select distinct e.category
    from public.event_registrations er join public.events e on e.id = er.event_id
    where er.user_id = (select auth.uid())
  )
  select e.*
  from public.events e
  cross join lateral (
    select 2 * (select count(*) from unnest(e.tags) t where t in (select interest_key from my_interests))
           + (case when e.category in (select category from my_interests) then 1 else 0 end)
           + (case when e.category in (select category from my_history) then 1 else 0 end) as score
  ) s
  where e.university_id = (select private.current_university_id())
    and e.status = 'published'
    and e.ends_at > now()
    and not exists (select 1 from public.event_registrations er
                    where er.event_id = e.id and er.user_id = (select auth.uid()))
    and s.score > 0
  order by s.score desc, e.starts_at, e.id
  limit least(greatest(coalesce(p_limit, 10), 1), 30);
$$;

-- Campus search: same audience rule for events (it runs as DEFINER).
create or replace function public.search_campus(
  p_query text,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  kind        text,
  id          uuid,
  title       text,
  subtitle    text,
  avatar_path text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query       text := btrim(coalesce(p_query, ''));
  v_pattern     text;
  v_university  uuid := private.current_university_id();
  v_member_evts boolean;
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('posts.view', v_university) then
    raise exception 'Search is available to verified members' using errcode = '42501';
  end if;
  if char_length(v_query) < 2 then
    return;
  end if;
  v_pattern := private.like_pattern(v_query);
  v_member_evts := private.viewer_sees_member_events();

  return query
  select r.kind, r.id, r.title, r.subtitle, r.avatar_path
  from (
    select 'event'::text as kind, e.id, e.title,
           private.format_event_time(e.starts_at, e.university_id) || ' · ' || e.location_name as subtitle,
           e.image_path as avatar_path, 0 as grp, e.starts_at as sort_time, e.title as sort_name
    from public.events e
    where e.university_id = v_university
      and e.status = 'published'
      and e.ends_at > now()
      and private.has_permission('events.view', v_university)
      and (e.host_kind = 'university' or v_member_evts or e.created_by = auth.uid())
      and (e.title ilike v_pattern or e.location_name ilike v_pattern or e.host_name ilike v_pattern)
    union all
    select 'active_member'::text, p.id, p.display_name,
           coalesce(org.organization_name, 'Active Member'),
           p.avatar_path, 1, null::timestamptz, p.display_name
    from public.profiles p
    left join lateral (
      select a.organization_name
      from public.active_member_applications a
      where a.applicant_id = p.id and a.status = 'approved'
      order by a.reviewed_at desc nulls last
      limit 1
    ) org on true
    where p.account_type = 'active_member'
      and p.verification_status = 'verified'
      and p.university_id = v_university
      and (p.display_name ilike v_pattern
           or p.username::text ilike v_pattern
           or org.organization_name ilike v_pattern)
  ) r
  order by r.grp, r.sort_time nulls last, r.sort_name, r.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
