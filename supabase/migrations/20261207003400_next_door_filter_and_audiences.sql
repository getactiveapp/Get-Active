-- =============================================================================
-- 3400: Phase 7 final changes from Jalen (message t35u, 2026-12-08)
--
--   1. Next Door filter. A viewer chooses "All schools" (the default) or a
--      radius of 10, 25, 50 or 100 miles. The old per-campus 60-mile limit
--      is gone (universities.next_door_radius_miles is dropped): an event its
--      host shares with other campuses can reach every campus, and the
--      viewer's filter decides what shows. next_door_universities() and
--      next_door_events() take the radius (null = all schools); the distance
--      and event counts respect it. Every other active Get Active campus is
--      listed automatically next to the schools an admin added by hand, so
--      "All schools" really is all of them. RSVPs stay with the host school.
--      The host toggle is renamed events.share_with_other_campuses (still off
--      by default). Admin-posted external listings still need an https link.
--   2. Alumni and Active Alum can use Next Door (permission added). They only
--      see events hosted by the school (Admin, Faculty, Staff, Active Alum),
--      the same rule as everywhere else. They don't get Friend Finder.
--   3. Friend Finder is for Students and Active Members only. Faculty, Staff
--      and Alumni lose the permission and, even with an individual grant or an
--      admin role, the database refuses them: they can't be in a deck, swipe,
--      match, be matched, invite or change settings. Leftover Friend Finder
--      data of those accounts is removed.
--      University Admins keep their admin and moderation access but never appear in a deck.
--   The 50 likes a day cap and "no direct messages" are unchanged.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Permissions
-- -----------------------------------------------------------------------------
insert into public.role_permissions (role, permission)
values ('alumni', 'community.next_door'), ('active_alum', 'community.next_door')
on conflict do nothing;

delete from public.role_permissions
 where permission = 'community.friend_finder' and role in ('faculty', 'staff');

-- -----------------------------------------------------------------------------
-- Friend Finder: Students and Active Members only
-- -----------------------------------------------------------------------------
create or replace function private.friend_finder_group(p_account_type public.account_type)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_account_type in ('student', 'active_member') then 'student' else null end;
$$;

-- The signed-in member may use Friend Finder (right account type + permission).
create or replace function private.friend_finder_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and private.friend_finder_group(p.account_type) is not null
      and private.has_permission('community.friend_finder', p.university_id)
  );
$$;
revoke all on function private.friend_finder_member() from public;
grant execute on function private.friend_finder_member() to authenticated;

-- Remove what Faculty, Staff, Alumni and admins-only accounts had before.
delete from public.event_invites i
 where exists (select 1 from public.profiles p
               where p.id in (i.sender_id, i.recipient_id)
                 and private.friend_finder_group(p.account_type) is null);
delete from public.friend_connections c
 where exists (select 1 from public.profiles p
               where p.id in (c.requester_id, c.addressee_id)
                 and private.friend_finder_group(p.account_type) is null);
delete from public.friend_finder_swipes s
 where exists (select 1 from public.profiles p
               where p.id in (s.swiper_id, s.target_id)
                 and private.friend_finder_group(p.account_type) is null);
delete from public.friend_finder_settings s
 where exists (select 1 from public.profiles p
               where p.id = s.user_id and private.friend_finder_group(p.account_type) is null);

drop policy "Members with Friend Finder save their settings" on public.friend_finder_settings;
drop policy "Members with Friend Finder update their settings" on public.friend_finder_settings;
create policy "Members with Friend Finder save their settings"
  on public.friend_finder_settings for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.friend_finder_member()));
create policy "Members with Friend Finder update their settings"
  on public.friend_finder_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select private.friend_finder_member()));

-- My matches: only for a member who can use Friend Finder, and only matches who still can.
create or replace function public.my_connections()
returns table (
  connection_id    uuid,
  user_id          uuid,
  display_name     text,
  avatar_path      text,
  account_type     public.account_type,
  major            text,
  shared_events    text[],
  created_at       timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select fc.id, p.id, p.display_name, p.avatar_path, p.account_type, p.major,
         coalesce((select array_agg(e.title order by e.starts_at)
                   from public.event_registrations r1
                   join public.event_registrations r2 on r2.event_id = r1.event_id and r2.user_id = p.id
                   join public.events e on e.id = r1.event_id
                   where r1.user_id = auth.uid() and e.status = 'published' and e.ends_at > now()), '{}'),
         coalesce(fc.responded_at, fc.created_at)
  from public.friend_connections fc
  join public.profiles p
    on p.id = case when fc.requester_id = auth.uid() then fc.addressee_id else fc.requester_id end
  where (fc.requester_id = auth.uid() or fc.addressee_id = auth.uid())
    and fc.status = 'accepted'
    and private.friend_finder_group(p.account_type) is not null
    and private.friend_finder_member()
    and not private.is_blocked_between(fc.requester_id, fc.addressee_id)
  order by coalesce(fc.responded_at, fc.created_at) desc;
$$;
revoke all on function public.my_connections() from public, anon;
grant execute on function public.my_connections() to authenticated;

create or replace function public.friend_finder_reset_passes()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null or not private.friend_finder_member() then
    raise exception 'Friend Finder isn''t available for your account' using errcode = '42501';
  end if;
  delete from public.friend_finder_swipes where swiper_id = auth.uid() and action = 'pass';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.friend_finder_reset_passes() from public, anon;
grant execute on function public.friend_finder_reset_passes() to authenticated;

-- Invite a match to an event (also checks both people are Friend Finder members).
create or replace function public.invite_to_event(p_event_id uuid, p_recipient_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
  v_event public.events;
  v_recipient uuid;
  v_sent integer := 0;
begin
  select * into v_me from public.profiles where id = v_uid;
  select * into v_event from public.events where id = p_event_id;
  if v_uid is null or not private.friend_finder_member() then
    raise exception 'Friend Finder isn''t available for your account' using errcode = '42501';
  end if;
  if not found or v_event.university_id is distinct from v_me.university_id
     or v_event.status <> 'published' or v_event.ends_at <= now()
     or not private.event_audience_allows(v_uid, v_event.university_id, v_event.host_kind, v_event.created_by) then
    raise exception 'Pick an upcoming event you can see' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_recipient_ids), 0) = 0 or cardinality(p_recipient_ids) > 20 then
    raise exception 'Choose up to 20 people' using errcode = '22023';
  end if;
  if (select count(*) from public.event_invites i
      where i.sender_id = v_uid and i.created_at > now() - interval '1 day')
     + cardinality(p_recipient_ids) > 30 then
    raise exception 'You can send up to 30 invites a day' using errcode = '54000';
  end if;
  foreach v_recipient in array p_recipient_ids loop
    if not exists (select 1 from public.profiles rp
                   where rp.id = v_recipient
                     and private.friend_finder_group(rp.account_type) is not null)
       or not exists (select 1 from public.friend_connections fc
                   where fc.status = 'accepted'
                     and least(fc.requester_id, fc.addressee_id) = least(v_uid, v_recipient)
                     and greatest(fc.requester_id, fc.addressee_id) = greatest(v_uid, v_recipient))
       or private.is_blocked_between(v_uid, v_recipient)
       or not private.event_audience_allows(v_recipient, v_event.university_id, v_event.host_kind, v_event.created_by) then
      raise exception 'You can only invite your Friend Finder matches who can see this event' using errcode = '42501';
    end if;
    insert into public.event_invites (event_id, university_id, sender_id, recipient_id)
    values (p_event_id, v_event.university_id, v_uid, v_recipient)
    on conflict do nothing;
    if found then
      v_sent := v_sent + 1;
      perform private.notify(v_recipient, 'friend_finder', 'Event invite',
        format('%s invited you to %s.', coalesce(nullif(v_me.display_name, ''), 'A match'), v_event.title),
        jsonb_build_object('route', '/events/' || p_event_id::text));
    end if;
  end loop;
  return v_sent;
end;
$$;
revoke all on function public.invite_to_event(uuid, uuid[]) from public, anon;
grant execute on function public.invite_to_event(uuid, uuid[]) to authenticated;


-- University Admins keep their admin and moderation access but never appear in
-- a Friend Finder deck (and can't be liked).
create or replace function private.friend_finder_pair_ok(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a <> p_b and exists (
    select 1 from public.profiles a, public.profiles b
    where a.id = p_a and b.id = p_b
      and a.university_id = b.university_id
      and b.verification_status = 'verified' and a.verification_status = 'verified'
      and private.friend_finder_group(a.account_type) = private.friend_finder_group(b.account_type)
      and private.friend_finder_active(p_a) and private.friend_finder_active(p_b)
      and not private.is_university_admin_user(p_b, b.university_id)
      and not private.is_blocked_between(p_a, p_b)
  );
$$;
revoke all on function private.friend_finder_pair_ok(uuid, uuid) from public;

create or replace function public.friend_finder_candidates(p_limit integer default 10)
returns table (
  user_id           uuid,
  display_name      text,
  avatar_path       text,
  account_type      public.account_type,
  major             text,
  university_name   text,
  class_year        smallint,
  intro             text,
  ask_me_about      text,
  interests         text[],
  shared_interests  text[],
  shared_events     text[],
  same_class_year   boolean,
  verified          boolean,
  remaining         integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
  v_my_settings public.friend_finder_settings;
begin
  select * into v_me from public.profiles where id = v_uid;
  if v_uid is null or v_me.university_id is null
     or not private.has_permission('community.friend_finder', v_me.university_id)
     or private.friend_finder_group(v_me.account_type) is null then
    raise exception 'Friend Finder isn''t available for your account' using errcode = '42501';
  end if;
  select * into v_my_settings from public.friend_finder_settings where friend_finder_settings.user_id = v_uid;
  if not coalesce(v_my_settings.discoverable, false) then
    raise exception 'Turn on Friend Finder to see classmates' using errcode = '42501';
  end if;

  return query
  with mine as (
    select pi.interest_key from public.profile_interests pi where pi.user_id = v_uid
  ),
  my_events as (
    select r.event_id from public.event_registrations r
    join public.events e on e.id = r.event_id
    where r.user_id = v_uid and e.status = 'published' and e.ends_at > now()
  ),
  candidates as (
    select p.id, p.display_name, p.avatar_path, p.account_type, p.major, p.graduation_year,
           p.verification_status, s.intro, s.ask_me_about, s.show_class_year, s.show_shared_events
    from public.friend_finder_settings s
    join public.profiles p on p.id = s.user_id
    where s.discoverable
      and s.university_id = v_me.university_id
      and p.university_id = v_me.university_id
      and p.verification_status = 'verified'
      and p.id <> v_uid
      and private.friend_finder_group(p.account_type) = private.friend_finder_group(v_me.account_type)
      and private.user_has_role_permission(p.id, 'community.friend_finder', v_me.university_id)
      and not private.is_blocked_between(v_uid, p.id)
      and not private.is_university_admin_user(p.id, v_me.university_id)
      and not exists (select 1 from public.friend_finder_swipes w
                      where w.swiper_id = v_uid and w.target_id = p.id)
      and not exists (select 1 from public.friend_connections fc
                      where fc.status = 'accepted'
                        and least(fc.requester_id, fc.addressee_id) = least(v_uid, p.id)
                        and greatest(fc.requester_id, fc.addressee_id) = greatest(v_uid, p.id))
  ),
  scored as (
    select c.*,
      coalesce((select array_agg(i.label order by (pi.interest_key in (select interest_key from mine)) desc, i.sort_order)
                from public.profile_interests pi
                join public.interests i on i.key = pi.interest_key
                where pi.user_id = c.id), '{}') as all_interests,
      coalesce((select array_agg(i.label order by i.sort_order)
                from public.profile_interests pi
                join public.interests i on i.key = pi.interest_key
                where pi.user_id = c.id and pi.interest_key in (select interest_key from mine)), '{}') as shared,
      case when c.show_shared_events and v_my_settings.show_shared_events then
        coalesce((select array_agg(e.title order by e.starts_at)
                  from public.event_registrations r
                  join public.events e on e.id = r.event_id
                  where r.user_id = c.id and r.event_id in (select event_id from my_events)), '{}')
      else '{}' end as events,
      (c.show_class_year and v_my_settings.show_class_year and c.graduation_year is not null
        and c.graduation_year = v_me.graduation_year) as same_year
    from candidates c
  )
  select s.id, s.display_name, s.avatar_path, s.account_type, s.major,
         (select u.name from public.universities u where u.id = v_me.university_id),
         case when s.show_class_year then s.graduation_year end,
         s.intro, s.ask_me_about,
         s.all_interests[1:12], s.shared, s.events[1:3], s.same_year,
         s.verification_status = 'verified',
         (count(*) over ())::integer
  from scored s
  order by cardinality(s.shared) * 2 + cardinality(s.events) * 3 + (case when s.same_year then 1 else 0 end) desc,
           md5(s.id::text || v_uid::text)
  limit least(greatest(coalesce(p_limit, 10), 1), 20);
end;
$$;
revoke all on function public.friend_finder_candidates(integer) from public, anon;
grant execute on function public.friend_finder_candidates(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- Next Door: the viewer's filter (All schools or a radius) replaces the host
-- campus's fixed radius
-- -----------------------------------------------------------------------------
alter table public.events rename column share_with_nearby to share_with_other_campuses;
alter index public.events_shared_nearby_idx rename to events_shared_campuses_idx;
comment on column public.events.share_with_other_campuses is
  'Host''s choice (off by default): show this published event in Next Door at other Get Active campuses. Viewers filter by All schools or a radius. RSVPs stay with the host school.';

alter table public.universities drop column next_door_radius_miles;

-- Can the viewer see this shared event in Next Door? (The radius is only a
-- viewing filter, not an access rule.)
create or replace function private.can_view_shared_nearby_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.events e
    join public.universities theirs on theirs.id = e.university_id
    where e.id = p_event_id
      and e.share_with_other_campuses and e.status = 'published' and e.ends_at > now()
      and theirs.is_active
      and e.university_id <> private.current_university_id()
      and private.has_permission('community.next_door', private.current_university_id())
      and (e.host_kind = 'university' or private.viewer_sees_member_events())
  );
$$;

-- The schools in the viewer's Next Door within a radius (null = all): the
-- neighbors a University Admin added, plus every other active Get Active campus.
create or replace function private.next_door_schools(p_radius_miles integer)
returns table (
  school_id            uuid,
  nearby_id            uuid,
  linked_university_id uuid,
  name                 text,
  city                 text,
  state                text,
  latitude             numeric,
  longitude            numeric,
  website_url          text,
  distance_miles       numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with home as (
    select u.* from public.universities u where u.id = private.current_university_id()
  ),
  all_schools as (
    select n.id as school_id, n.id as nearby_id, n.linked_university_id, n.name, n.city, n.state,
           n.latitude, n.longitude, n.website_url,
           private.distance_miles(home.latitude, home.longitude, n.latitude, n.longitude) as distance_miles
    from home join public.nearby_universities n on n.university_id = home.id
    union all
    select t.id, null::uuid, t.id, t.name, t.city, t.state, t.latitude, t.longitude, null::text,
           private.distance_miles(home.latitude, home.longitude, t.latitude, t.longitude)
    from home
    join public.universities t on t.id <> home.id and t.is_active
    where not exists (select 1 from public.nearby_universities n
                      where n.university_id = home.id and n.linked_university_id = t.id)
  )
  select s.* from all_schools s
  where p_radius_miles is null or s.distance_miles <= p_radius_miles;
$$;
revoke all on function private.next_door_schools(integer) from public;

drop function public.next_door_universities();
drop function public.next_door_events(uuid, text, uuid);
drop function private.next_door_event_rows(uuid, text, uuid);

-- Rows for one school (or all), or one event, that the viewer may see. Internal.
create or replace function private.next_door_event_rows(
  p_school_id uuid, p_kind text, p_event_id uuid, p_radius_miles integer)
returns table (
  kind                 text,
  id                   uuid,
  nearby_university_id uuid,
  university_name      text,
  title                text,
  description          text,
  host_name            text,
  starts_at            timestamptz,
  ends_at              timestamptz,
  time_zone            text,
  location_name        text,
  location_address     text,
  image_path           text,
  tags                 text[],
  going_count          integer,
  like_count           integer,
  liked                boolean,
  source_url           text
)
language sql
stable
security definer
set search_path = ''
as $$
  with home as (
    select u.* from public.universities u where u.id = private.current_university_id()
  ),
  schools as (
    select s.* from private.next_door_schools(p_radius_miles) s
    where p_school_id is null or s.school_id = p_school_id
  )
  select 'shared'::text, e.id, s.school_id, s.name, e.title, e.description, e.host_name, e.starts_at, e.ends_at,
         theirs.timezone, e.location_name, e.location_address, e.image_path,
         coalesce((select array_agg(i.label order by i.sort_order) from public.interests i
                   where i.key = any (e.tags)), '{}'),
         e.going_count,
         (select count(*)::integer from public.event_likes l where l.event_id = e.id),
         exists (select 1 from public.event_likes l where l.event_id = e.id and l.user_id = auth.uid()),
         null::text
  from schools s
  join public.universities theirs on theirs.id = s.linked_university_id and theirs.is_active
  join public.events e on e.university_id = theirs.id
  where (p_kind is null or p_kind = 'shared')
    and (p_event_id is null or e.id = p_event_id)
    and e.share_with_other_campuses and e.status = 'published' and e.ends_at > now()
    and (e.host_kind = 'university' or private.viewer_sees_member_events())
  union all
  select 'external'::text, x.id, s.school_id, s.name, x.title, x.description, x.host_name, x.starts_at, x.ends_at,
         home.timezone, x.location_name, x.location_address, null::text, x.tags, null::integer,
         (select count(*)::integer from public.event_likes l where l.external_event_id = x.id),
         exists (select 1 from public.event_likes l where l.external_event_id = x.id and l.user_id = auth.uid()),
         x.source_url
  from home
  cross join schools s
  join public.external_events x on x.nearby_university_id = s.nearby_id
  where (p_kind is null or p_kind = 'external')
    and (p_event_id is null or x.id = p_event_id)
    and x.cancelled_at is null and x.ends_at > now();
$$;
revoke all on function private.next_door_event_rows(uuid, text, uuid, integer) from public;

-- Schools, closest first (schools without coordinates last), with distance and
-- the number of upcoming events. p_radius_miles null = All schools.
create or replace function public.next_door_universities(p_radius_miles integer default null)
returns table (
  id                   uuid,
  name                 text,
  city                 text,
  state                text,
  latitude             numeric,
  longitude            numeric,
  website_url          text,
  linked_university_id uuid,
  on_get_active        boolean,
  distance_miles       numeric,
  event_count          integer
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
     or not private.has_permission('community.next_door', v_university) then
    raise exception 'Next Door isn''t available for your account' using errcode = '42501';
  end if;
  if p_radius_miles is not null and p_radius_miles not between 1 and 500 then
    raise exception 'Choose a distance between 1 and 500 miles, or all schools' using errcode = '22023';
  end if;
  return query
  select s.school_id, s.name, s.city, s.state, s.latitude, s.longitude, s.website_url,
         s.linked_university_id, s.linked_university_id is not null, s.distance_miles,
         (select count(*)::integer from private.next_door_event_rows(s.school_id, null, null, p_radius_miles))
  from private.next_door_schools(p_radius_miles) s
  order by 10 asc nulls last, s.name;
end;
$$;
revoke all on function public.next_door_universities(integer) from public, anon;
grant execute on function public.next_door_universities(integer) to authenticated;

-- Upcoming events for one school (p_nearby_id), or all schools in range, or one
-- event (p_kind 'shared' | 'external'). p_radius_miles null = All schools.
create or replace function public.next_door_events(
  p_nearby_id uuid default null,
  p_kind text default null,
  p_event_id uuid default null,
  p_radius_miles integer default null
)
returns table (
  kind                 text,
  id                   uuid,
  nearby_university_id uuid,
  university_name      text,
  title                text,
  description          text,
  host_name            text,
  starts_at            timestamptz,
  ends_at              timestamptz,
  time_zone            text,
  location_name        text,
  location_address     text,
  image_path           text,
  tags                 text[],
  going_count          integer,
  like_count           integer,
  liked                boolean,
  source_url           text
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
     or not private.has_permission('community.next_door', v_university) then
    raise exception 'Next Door isn''t available for your account' using errcode = '42501';
  end if;
  if p_kind is not null and p_kind not in ('shared', 'external') then
    raise exception 'Unknown event kind' using errcode = '22023';
  end if;
  if p_radius_miles is not null and p_radius_miles not between 1 and 500 then
    raise exception 'Choose a distance between 1 and 500 miles, or all schools' using errcode = '22023';
  end if;
  return query
  select r.* from private.next_door_event_rows(p_nearby_id, p_kind, p_event_id, p_radius_miles) r
  order by r.starts_at, r.id
  limit 100;
end;
$$;
revoke all on function public.next_door_events(uuid, text, uuid, integer) from public, anon;
grant execute on function public.next_door_events(uuid, text, uuid, integer) to authenticated;
