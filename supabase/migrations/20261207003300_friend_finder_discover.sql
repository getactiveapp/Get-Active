-- =============================================================================
-- 3300: Phase 7 redesign — Friend Finder "Discover" (swipe cards), from
-- Jalen's prototype (2026-12-08). Kept clean and private:
--
--   * profiles.major (major or program) and an optional "Ask me about…" line
--     on the Friend Finder settings.
--   * friend_finder_swipes: like or pass, remembered. Mutual likes create the
--     existing private friend_connections row (accepted). A like is never
--     shown to the other person unless it's mutual. 50 likes a day.
--   * friend_finder_candidates(): one card at a time; only opted-in, verified
--     members of the same university in the same group (students + Active
--     Members; Faculty + Staff), not blocked, not yet swiped, not connected.
--   * invite_to_event(): after a match, invite a connection to an event (an
--     in-app notification; there is no direct messaging, spec §26).
--   * The 3000 request/accept flow is replaced by mutual likes.
-- =============================================================================

alter table public.profiles
  add column major text check (char_length(major) <= 80);
comment on column public.profiles.major is 'Major or program (optional), shown on Friend Finder cards.';

alter table public.friend_finder_settings
  add column ask_me_about text not null default '' check (char_length(ask_me_about) <= 80);

create or replace function private.guard_friend_finder_settings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') and auth.uid() is null then
    return new;
  end if;
  new.user_id := auth.uid();
  new.university_id := private.current_university_id();
  new.intro := btrim(new.intro);
  new.ask_me_about := btrim(new.ask_me_about);
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Swipes
-- -----------------------------------------------------------------------------
create table public.friend_finder_swipes (
  swiper_id     uuid not null references public.profiles (id) on delete cascade,
  target_id     uuid not null references public.profiles (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  action        text not null check (action in ('like', 'pass')),
  created_at    timestamptz not null default now(),
  primary key (swiper_id, target_id),
  constraint friend_finder_swipes_not_self check (swiper_id <> target_id)
);
create index friend_finder_swipes_target_idx on public.friend_finder_swipes (target_id, action);
create index friend_finder_swipes_recent_idx on public.friend_finder_swipes (swiper_id, created_at desc);
create index friend_finder_swipes_university_idx on public.friend_finder_swipes (university_id);

comment on table public.friend_finder_swipes is
  'Friend Finder likes and passes. Each member reads only their own; a like is revealed only when it''s mutual.';

alter table public.friend_finder_swipes enable row level security;
revoke all on public.friend_finder_swipes from anon;
revoke insert, update on public.friend_finder_swipes from authenticated;
create policy "Members see their own swipes"
  on public.friend_finder_swipes for select to authenticated
  using (swiper_id = (select auth.uid()));

-- Can these two members see each other in Friend Finder right now?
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
      and not private.is_blocked_between(p_a, p_b)
  );
$$;
revoke all on function private.friend_finder_pair_ok(uuid, uuid) from public;

-- -----------------------------------------------------------------------------
-- Discover: the next cards
-- -----------------------------------------------------------------------------
drop function public.friend_finder_matches(text, integer, integer);
drop function public.request_connection(uuid);
drop function public.respond_connection(uuid, boolean);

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

-- Like or pass. Returns 'matched' when the like is mutual (and creates the
-- private connection), otherwise 'liked' or 'passed'.
create or replace function public.friend_finder_swipe(p_user_id uuid, p_action text)
returns table (result text, connection_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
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
  if exists (select 1 from public.friend_finder_swipes w where w.swiper_id = v_uid and w.target_id = p_user_id) then
    raise exception 'You already answered for this member' using errcode = '23505';
  end if;
  if p_action = 'like' and (select count(*) from public.friend_finder_swipes w
       where w.swiper_id = v_uid and w.action = 'like' and w.created_at > now() - interval '1 day') >= 50 then
    raise exception 'You can like up to 50 people a day. Come back tomorrow.' using errcode = '54000';
  end if;

  insert into public.friend_finder_swipes (swiper_id, target_id, university_id, action)
  values (v_uid, p_user_id, v_me.university_id, p_action);

  if p_action = 'pass' then
    return query select 'passed'::text, null::uuid;
    return;
  end if;
  if not exists (select 1 from public.friend_finder_swipes w
                 where w.swiper_id = p_user_id and w.target_id = v_uid and w.action = 'like') then
    return query select 'liked'::text, null::uuid;
    return;
  end if;

  insert into public.friend_connections (university_id, requester_id, addressee_id, status, responded_at)
  values (v_me.university_id, p_user_id, v_uid, 'accepted', now())
  on conflict ((least(requester_id, addressee_id)), (greatest(requester_id, addressee_id)))
  do update set status = 'accepted', responded_at = now()
  returning id into v_conn;
  perform private.notify(p_user_id, 'friend_finder', 'It''s a match',
    format('You and %s both want to connect on Friend Finder.', coalesce(nullif(v_me.display_name, ''), 'a classmate')),
    '{"route": "/friend-finder"}');
  return query select 'matched'::text, v_conn;
end;
$$;
revoke all on function public.friend_finder_swipe(uuid, text) from public, anon;
grant execute on function public.friend_finder_swipe(uuid, text) to authenticated;

-- See people you passed on again (likes stay).
create or replace function public.friend_finder_reset_passes()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  delete from public.friend_finder_swipes where swiper_id = auth.uid() and action = 'pass';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.friend_finder_reset_passes() from public, anon;
grant execute on function public.friend_finder_reset_passes() to authenticated;

-- My matches (accepted connections), newest first, with what we share.
drop function public.my_connections();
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
    and not private.is_blocked_between(fc.requester_id, fc.addressee_id)
  order by coalesce(fc.responded_at, fc.created_at) desc;
$$;
revoke all on function public.my_connections() from public, anon;
grant execute on function public.my_connections() to authenticated;

-- -----------------------------------------------------------------------------
-- Invite a connection to an event (notification only; no messages)
-- -----------------------------------------------------------------------------
create table public.event_invites (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  sender_id     uuid not null references public.profiles (id) on delete cascade,
  recipient_id  uuid not null references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  constraint event_invites_not_self check (sender_id <> recipient_id)
);
create unique index event_invites_once on public.event_invites (event_id, sender_id, recipient_id);
create index event_invites_sender_recent_idx on public.event_invites (sender_id, created_at desc);
create index event_invites_recipient_idx on public.event_invites (recipient_id);
create index event_invites_university_idx on public.event_invites (university_id);

alter table public.event_invites enable row level security;
revoke all on public.event_invites from anon;
revoke insert, update, delete on public.event_invites from authenticated;
create policy "Members see invites they sent or got"
  on public.event_invites for select to authenticated
  using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));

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
  if v_uid is null or not found or v_event.university_id is distinct from v_me.university_id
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
    if not exists (select 1 from public.friend_connections fc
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
