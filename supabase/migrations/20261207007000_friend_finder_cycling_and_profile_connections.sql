-- =============================================================================
-- 7000: Friend Finder pass-weighted deck cycling & Profile Connections + Events
--
--   1. Pass tracking on public.friend_finder_swipes:
--      - Adds pass_count (integer) and last_passed_at (timestamptz) so passed
--        profiles are deprioritized (growing cooldown + lower rank the more
--        times passed) while still cycling back into the deck occasionally.
--      - Updates friend_finder_swipe() so a previously passed member can be
--        passed again (incrementing pass_count & updating last_passed_at) or
--        liked later (upgrading the row to 'like' and matching if mutual).
--        Already-liked and already-connected members remain protected.
--      - Updates friend_finder_candidates() to return:
--          Tier 0: Unseen candidates first (ranked by shared interests/events)
--          Tier 1: Cooldown-expired passed candidates (fewest & oldest passes)
--          Tier 2: Recently-passed candidates for deck wrap-around (fewest &
--                  oldest passes first, so you never get stuck in a dead end).
--        remaining continues to report the count of unseen (Tier 0) candidates.
--   2. Profile Connections with upcoming events:
--      - Adds public.my_connections_with_events() returning each mutual
--        accepted connection (verified, same university, non-blocked) along
--        with the published, non-moderated, audience-visible upcoming events
--        that connection is registered for.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Pass tracking columns & partial composite index on friend_finder_swipes
-- -----------------------------------------------------------------------------
alter table public.friend_finder_swipes
  add column if not exists pass_count integer not null default 0 check (pass_count >= 0),
  add column if not exists last_passed_at timestamptz;

-- Backfill existing pass rows idempotently.
update public.friend_finder_swipes
   set pass_count = greatest(pass_count, 1),
       last_passed_at = coalesce(last_passed_at, created_at)
 where action = 'pass'
   and (pass_count = 0 or last_passed_at is null);

create index if not exists friend_finder_swipes_passes_idx
  on public.friend_finder_swipes (swiper_id, pass_count asc, last_passed_at asc)
  where action = 'pass';

-- -----------------------------------------------------------------------------
-- 2. Updated friend_finder_swipe: allow re-passing or upgrading a pass to like
-- -----------------------------------------------------------------------------
create or replace function public.friend_finder_swipe(p_user_id uuid, p_action text)
returns table (result text, connection_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
  v_existing public.friend_finder_swipes;
  v_conn uuid;
begin
  if p_action is null or p_action not in ('like', 'pass') then
    raise exception 'Choose like or pass' using errcode = '22023';
  end if;
  select * into v_me from public.profiles where id = v_uid;
  if v_uid is null or not private.friend_finder_active(v_uid) then
    raise exception 'Turn on Friend Finder to see classmates' using errcode = '42501';
  end if;
  if p_user_id is null or not private.friend_finder_pair_ok(v_uid, p_user_id) then
    raise exception 'This member isn''t available in Friend Finder' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.friend_connections fc
    where fc.status = 'accepted'
      and least(fc.requester_id, fc.addressee_id) = least(v_uid, p_user_id)
      and greatest(fc.requester_id, fc.addressee_id) = greatest(v_uid, p_user_id)
  ) then
    raise exception 'You are already connected with this member' using errcode = '23505';
  end if;

  select * into v_existing
  from public.friend_finder_swipes w
  where w.swiper_id = v_uid and w.target_id = p_user_id;

  if found and v_existing.action = 'like' then
    raise exception 'You already answered for this member' using errcode = '23505';
  end if;

  if p_action = 'like' and (
    select count(*) from public.friend_finder_swipes w
    where w.swiper_id = v_uid and w.action = 'like' and w.created_at > now() - interval '1 day'
  ) >= 50 then
    raise exception 'You can like up to 50 people a day. Come back tomorrow.' using errcode = '54000';
  end if;

  if p_action = 'pass' then
    if found then
      update public.friend_finder_swipes
         set pass_count = pass_count + 1,
             last_passed_at = now()
       where swiper_id = v_uid and target_id = p_user_id;
    else
      insert into public.friend_finder_swipes (
        swiper_id, target_id, university_id, action, pass_count, last_passed_at
      )
      values (v_uid, p_user_id, v_me.university_id, 'pass', 1, now());
    end if;
    return query select 'passed'::text, null::uuid;
    return;
  end if;

  -- p_action = 'like'
  if found then
    update public.friend_finder_swipes
       set action = 'like',
           created_at = now()
     where swiper_id = v_uid and target_id = p_user_id;
  else
    insert into public.friend_finder_swipes (
      swiper_id, target_id, university_id, action, pass_count, last_passed_at
    )
    values (v_uid, p_user_id, v_me.university_id, 'like', 0, null);
  end if;

  if not exists (
    select 1 from public.friend_finder_swipes w
    where w.swiper_id = p_user_id and w.target_id = v_uid and w.action = 'like'
  ) then
    return query select 'liked'::text, null::uuid;
    return;
  end if;

  insert into public.friend_connections (university_id, requester_id, addressee_id, status, responded_at)
  values (v_me.university_id, p_user_id, v_uid, 'accepted', now())
  on conflict ((least(requester_id, addressee_id)), (greatest(requester_id, addressee_id)))
  do update set status = 'accepted', responded_at = now()
  returning id into v_conn;

  perform private.notify(
    p_user_id,
    'friend_finder',
    'It''s a match',
    format('You and %s both want to connect on Friend Finder.', coalesce(nullif(v_me.display_name, ''), 'a classmate')),
    '{"route": "/friend-finder"}'
  );
  return query select 'matched'::text, v_conn;
end;
$$;
revoke all on function public.friend_finder_swipe(uuid, text) from public, anon;
grant execute on function public.friend_finder_swipe(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Updated friend_finder_candidates: unseen first, passed deprioritized & cycled
-- -----------------------------------------------------------------------------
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
     or private.friend_finder_user_group(v_me.id, v_me.account_type) is null then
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
           p.verification_status, s.intro, s.ask_me_about, s.show_class_year, s.show_shared_events,
           coalesce(w.pass_count, 0) as pass_count,
           coalesce(w.last_passed_at, w.created_at) as last_passed_at,
           case
             when w.target_id is null then 0
             when coalesce(w.last_passed_at, w.created_at)
                  <= now() - (interval '12 hours' * least(greatest(coalesce(w.pass_count, 1), 1), 14)) then 1
             else 2
           end as pass_tier
    from public.friend_finder_settings s
    join public.profiles p on p.id = s.user_id
    left join public.friend_finder_swipes w
      on w.swiper_id = v_uid and w.target_id = p.id and w.action = 'pass'
    where s.discoverable
      and s.university_id = v_me.university_id
      and p.university_id = v_me.university_id
      and p.verification_status = 'verified'
      and p.id <> v_uid
      and private.friend_finder_user_group(p.id, p.account_type)
          = private.friend_finder_user_group(v_me.id, v_me.account_type)
      and private.user_has_role_permission(p.id, 'community.friend_finder', v_me.university_id)
      and not private.is_blocked_between(v_uid, p.id)
      and not (private.is_university_admin_user(p.id, v_me.university_id)
               and not private.is_app_owner_user(p.id))
      and not exists (
        select 1 from public.friend_finder_swipes wl
        where wl.swiper_id = v_uid and wl.target_id = p.id and wl.action = 'like'
      )
      and not exists (
        select 1 from public.friend_connections fc
        where fc.status = 'accepted'
          and least(fc.requester_id, fc.addressee_id) = least(v_uid, p.id)
          and greatest(fc.requester_id, fc.addressee_id) = greatest(v_uid, p.id)
      )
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
         (count(*) filter (where s.pass_tier = 0) over ())::integer
  from scored s
  order by
    s.pass_tier asc,
    case when s.pass_tier = 0 then 0 else s.pass_count end asc,
    case when s.pass_tier = 0 then null else s.last_passed_at end asc nulls first,
    cardinality(s.shared) * 2 + cardinality(s.events) * 3 + (case when s.same_year then 1 else 0 end) desc,
    md5(s.id::text || v_uid::text)
  limit least(greatest(coalesce(p_limit, 10), 1), 20);
end;
$$;
revoke all on function public.friend_finder_candidates(integer) from public, anon;
grant execute on function public.friend_finder_candidates(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Profile Connections with upcoming events they are going to
-- -----------------------------------------------------------------------------
create or replace function public.my_connections_with_events()
returns table (
  connection_id    uuid,
  user_id          uuid,
  display_name     text,
  username         text,
  avatar_path      text,
  account_type     public.account_type,
  major            text,
  graduation_year  smallint,
  connected_at     timestamptz,
  upcoming_events  jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
begin
  if v_uid is null then
    return;
  end if;
  select * into v_me from public.profiles where id = v_uid;
  if not found or v_me.university_id is null or v_me.verification_status <> 'verified'
     or not private.friend_finder_member() then
    return;
  end if;

  return query
  select
    fc.id as connection_id,
    p.id as user_id,
    p.display_name,
    p.username::text as username,
    p.avatar_path,
    p.account_type,
    p.major,
    p.graduation_year,
    coalesce(fc.responded_at, fc.created_at) as connected_at,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', e.id,
            'title', e.title,
            'starts_at', e.starts_at,
            'ends_at', e.ends_at,
            'location_name', e.location_name
          )
          order by e.starts_at asc, e.id asc
        )
        from public.event_registrations r
        join public.events e on e.id = r.event_id
        where r.user_id = p.id
          and e.status = 'published'
          and e.ends_at > now()
          and e.under_review_at is null
          and (e.university_id = v_me.university_id or e.share_with_other_campuses)
          and private.event_audience_allows(v_uid, e.university_id, e.host_kind, e.created_by)
      ),
      '[]'::jsonb
    ) as upcoming_events
  from public.friend_connections fc
  join public.profiles p
    on p.id = case when fc.requester_id = v_uid then fc.addressee_id else fc.requester_id end
  where (fc.requester_id = v_uid or fc.addressee_id = v_uid)
    and fc.status = 'accepted'
    and fc.university_id = v_me.university_id
    and p.university_id = v_me.university_id
    and p.verification_status = 'verified'
    and private.friend_finder_user_group(p.id, p.account_type) is not null
    and not private.is_blocked_between(fc.requester_id, fc.addressee_id)
  order by coalesce(fc.responded_at, fc.created_at) desc, p.id asc;
end;
$$;
revoke all on function public.my_connections_with_events() from public, anon;
grant execute on function public.my_connections_with_events() to authenticated;
