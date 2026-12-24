-- =============================================================================
-- 6700: Owner full feature access — Friend Finder, Alumni Hub & Alumni Network.
--
-- Founders holding the Owner role (public.app_owners) can access every feature
-- in the app regardless of their underlying account_type, including:
--   * Friend Finder (settings, discovery deck, swipes, matches, event invites)
--   * Alumni Hub, Alumni Network, and Alumni Profile
-- Regular Alumni, Faculty, Staff and non-owner University Admins keep the
-- existing restrictions enforced in Postgres.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Friend Finder: include Owners alongside Students and Active Members
-- -----------------------------------------------------------------------------
create or replace function private.friend_finder_user_group(
  p_user_id      uuid,
  p_account_type public.account_type
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_account_type in ('student', 'active_member')
      or private.is_app_owner_user(p_user_id)
    then 'student'
    else null
  end;
$$;
revoke all on function private.friend_finder_user_group(uuid, public.account_type) from public;
grant execute on function private.friend_finder_user_group(uuid, public.account_type) to authenticated, service_role;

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
      and private.friend_finder_user_group(p.id, p.account_type) is not null
      and private.has_permission('community.friend_finder', p.university_id)
  );
$$;
revoke all on function private.friend_finder_member() from public;
grant execute on function private.friend_finder_member() to authenticated;

create or replace function private.friend_finder_active(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.friend_finder_settings s
    join public.profiles p on p.id = s.user_id
    where s.user_id = p_user_id and s.discoverable
      and p.university_id = s.university_id
      and private.friend_finder_user_group(p.id, p.account_type) is not null
      and private.user_has_role_permission(p_user_id, 'community.friend_finder', p.university_id)
  );
$$;
revoke all on function private.friend_finder_active(uuid) from public;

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
      and private.friend_finder_user_group(a.id, a.account_type)
          = private.friend_finder_user_group(b.id, b.account_type)
      and private.friend_finder_active(p_a) and private.friend_finder_active(p_b)
      and not (private.is_university_admin_user(p_b, b.university_id)
               and not private.is_app_owner_user(p_b))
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
           p.verification_status, s.intro, s.ask_me_about, s.show_class_year, s.show_shared_events
    from public.friend_finder_settings s
    join public.profiles p on p.id = s.user_id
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
    and private.friend_finder_user_group(p.id, p.account_type) is not null
    and private.friend_finder_member()
    and not private.is_blocked_between(fc.requester_id, fc.addressee_id)
  order by coalesce(fc.responded_at, fc.created_at) desc;
$$;
revoke all on function public.my_connections() from public, anon;
grant execute on function public.my_connections() to authenticated;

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
                     and private.friend_finder_user_group(rp.id, rp.account_type) is not null)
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
        jsonb_build_object('route', '/events/' || p_event_id::text, 'event_id', p_event_id));
    end if;
  end loop;
  return v_sent;
end;
$$;
revoke all on function public.invite_to_event(uuid, uuid[]) from public, anon;
grant execute on function public.invite_to_event(uuid, uuid[]) to authenticated;

-- -----------------------------------------------------------------------------
-- Alumni Hub, Alumni Network & Alumni Profile: include Owners regardless of account_type
-- -----------------------------------------------------------------------------
create or replace function private.can_view_alumni_network(p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_university_id is not null and (
    exists (select 1 from private.user_roles(auth.uid(), p_university_id) r(role)
            where r.role in ('alumni', 'active_alum', 'university_admin', 'owner'))
  );
$$;
revoke all on function private.can_view_alumni_network(uuid) from public;
grant execute on function private.can_view_alumni_network(uuid) to authenticated, service_role;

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
  if not found or (v_p.account_type not in ('alumni', 'active_alum')
                   and not private.is_app_owner_user(new.user_id)) then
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
