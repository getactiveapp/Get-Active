-- 5600: Phase 13 (security / privacy / safety), part 2: blocking everywhere, events under
-- review, and more backend rate limits.
--
-- Blocking (Phase 7) already hid posts, Friend Finder, shares, invites, The Yard listings, the
-- Alumni network, search results for people and new-post alerts. This closes the gaps so a
-- block works both ways across the app, enforced by RLS and RPCs:
-- * Profiles: a member you blocked (or who blocked you) can't be opened or looked up.
-- * Interests of blocked members are hidden too.
-- * Events hosted by a member (not official university events) disappear both ways, unless
--   you're already going. New sign-ups are refused.
-- * Hosts' attendee / sign-up / check-in lists leave out members they blocked or who blocked
--   them (University Admins and anyone with events.manage_any still see everyone).
-- * Yard sellers see a blocked bidder as "Bidder n" instead of their name.
-- * Search and the Alumni hub leave out blocked members' events.
-- University Admins' moderation and admin views are not affected by blocks.
--
-- Events hidden for review (5500) are also left out of search, Next Door, the Alumni hub and
-- weekly HYPE MAN picks.
--
-- New rate limits: 40 event sign-ups a day, 30 blocks a day (500 in total, unchanged).

-- -----------------------------------------------------------------------------
-- Events
-- -----------------------------------------------------------------------------
create or replace function private.event_visible_to_viewer(
  p_event_id uuid, p_host_kind public.event_host_kind, p_created_by uuid, p_under_review_at timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_under_review_at is null
          and (p_host_kind = 'university' or p_created_by is null
               or not private.is_blocked_between(auth.uid(), p_created_by)))
      or exists (select 1 from public.event_registrations r
                 where r.event_id = p_event_id and r.user_id = auth.uid());
$$;
revoke all on function private.event_visible_to_viewer(uuid, public.event_host_kind, uuid, timestamptz) from public;
grant execute on function private.event_visible_to_viewer(uuid, public.event_host_kind, uuid, timestamptz) to authenticated;

drop policy "Members see published events at their university" on public.events;
create policy "Members see published events at their university"
  on public.events for select to authenticated
  using (
    ((status <> 'draft')
      and (select private.has_permission('events.view', events.university_id))
      and ((host_kind = 'university') or (select private.viewer_sees_member_events()))
      and private.event_visible_to_viewer(id, host_kind, created_by, under_review_at))
    or (created_by = (select auth.uid()))
    or (select private.has_permission('events.manage_any', events.university_id))
    or ((organization_id is not null) and (select private.can_manage_org(events.organization_id)))
    or ((status <> 'draft') and (select private.can_moderate_reports(events.university_id))));

-- Sign-ups: refused for events under review or hosted by someone blocked either way; 40 a day.
create or replace function private.guard_registration_safety()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
  v_recent integer;
begin
  if auth.uid() is null then
    return new;  -- service role / maintenance
  end if;
  select * into v_event from public.events where id = new.event_id;
  if not found then
    return new;  -- validate_registration reports it
  end if;
  if v_event.under_review_at is not null then
    raise exception 'This event is being reviewed by a University Admin, so it isn''t taking new sign-ups'
      using errcode = '23514';
  end if;
  if v_event.host_kind = 'member' and v_event.created_by is not null
     and private.is_blocked_between(new.user_id, v_event.created_by) then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('registrations:' || new.user_id::text, 0));
  select count(*) into v_recent from public.event_registrations
  where user_id = new.user_id and created_at > now() - interval '1 day';
  if v_recent >= 40 then
    raise exception 'You can sign up for up to 40 events a day' using errcode = '54000';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_registration_safety() from public;
create trigger event_registrations_guard_safety
  before insert on public.event_registrations
  for each row execute function private.guard_registration_safety();

drop policy "Members see their own registrations; managers see their events'" on public.event_registrations;
create policy "Members see their own registrations; managers see their events'"
  on public.event_registrations for select to authenticated
  using (
    (user_id = (select auth.uid()))
    or (exists (select 1 from public.events e
                where e.id = event_registrations.event_id
                  and ((select private.can_manage_event(e.created_by, e.university_id))
                       or ((e.organization_id is not null) and (select private.can_manage_org(e.organization_id)))))
        and ((select private.has_permission('events.manage_any', event_registrations.university_id))
             or not private.is_blocked_between((select auth.uid()), event_registrations.user_id))));

drop policy "Attendance is visible to the member, the host and authorized st" on public.event_attendance;
create policy "Attendance is visible to the member, the host and authorized st"
  on public.event_attendance for select to authenticated
  using (
    ((user_id = (select auth.uid())) and private.has_permission('attendance.view_own', university_id))
    or (private.has_permission('attendance.view_own_events', university_id)
        and exists (select 1 from public.events e
                    where e.id = event_attendance.event_id
                      and ((e.created_by = (select auth.uid()))
                           or ((e.organization_id is not null) and private.can_manage_org(e.organization_id))))
        and not private.is_blocked_between((select auth.uid()), event_attendance.user_id))
    or private.has_permission('attendance.view_university', university_id));

-- -----------------------------------------------------------------------------
-- Profiles and interests (one SELECT and one UPDATE policy each; see the 5700 advisor notes)
-- -----------------------------------------------------------------------------
drop policy "University admins can read all profiles at their university" on public.profiles;
drop policy "Users can read their own profile" on public.profiles;
drop policy "Verified members can read profiles at their university" on public.profiles;
create policy "Members read profiles they may see"
  on public.profiles for select to authenticated
  using (
    (id = (select auth.uid()))
    or private.has_permission('users.manage', university_id)
    or ((verification_status = 'verified')
        and (university_id = (select private.current_university_id()))
        and private.has_permission('posts.view', university_id)
        and not private.is_blocked_between((select auth.uid()), id)));

drop policy "University admins can update profiles at their university" on public.profiles;
drop policy "Users can update their own profile" on public.profiles;
create policy "Members update their own profile; admins update their university's"
  on public.profiles for update to authenticated
  using ((id = (select auth.uid())) or private.has_permission('users.manage', university_id))
  with check ((id = (select auth.uid())) or private.has_permission('users.manage', university_id));

drop policy "Members manage their own interests" on public.profile_interests;
drop policy "Verified members see interests at their university" on public.profile_interests;
create policy "Members see their own interests and visible members' interests"
  on public.profile_interests for select to authenticated
  using (
    (user_id = (select auth.uid()))
    or exists (select 1 from public.profiles p
               where p.id = profile_interests.user_id
                 and p.verification_status = 'verified'
                 and p.university_id = (select private.current_university_id())
                 and (select private.has_permission('posts.view', p.university_id))
                 and not private.is_blocked_between((select auth.uid()), p.id)));
create policy "Members add their own interests"
  on public.profile_interests for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "Members change their own interests"
  on public.profile_interests for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "Members remove their own interests"
  on public.profile_interests for delete to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Functions updated in place (same signatures; only the marked lines changed)
-- -----------------------------------------------------------------------------
-- search_campus: events under review or hosted by a blocked member are left out.
CREATE OR REPLACE FUNCTION public.search_campus(p_query text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(kind text, id uuid, title text, subtitle text, avatar_path text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      and e.under_review_at is null
      and (e.host_kind = 'university' or not private.is_blocked_between(auth.uid(), e.created_by))
      and private.has_permission('events.view', v_university)
      and (e.host_kind = 'university' or v_member_evts or e.created_by = auth.uid())
      and (e.title ilike v_pattern or e.location_name ilike v_pattern or e.host_name ilike v_pattern)
    union all
    select 'organization'::text, o.id, o.name,
           case o.category
             when 'student_organization' then 'Student organization'
             when 'greek_life' then 'Greek life'
             when 'sports_recreation' then 'Sports & recreation'
             when 'arts_culture' then 'Arts & culture'
             when 'academic_professional' then 'Academic & professional'
             when 'service_community' then 'Service & community'
             when 'faith_spiritual' then 'Faith & spiritual'
             when 'entertainment_promoter' then 'Entertainment & promoters'
             when 'business_vendor' then 'Business & vendors'
             when 'campus_office' then 'Campus office'
             else 'Organization' end,
           o.logo_path, 1, null::timestamptz, o.name
    from public.organizations o
    where o.university_id = v_university
      and o.status = 'active'
      and private.has_permission('events.view', v_university)
      and (o.kind = 'university' or v_member_evts)
      and (o.name ilike v_pattern or o.description ilike v_pattern)
    union all
    select 'active_member'::text, p.id, p.display_name,
           coalesce(org.organization_name, 'Active Member'),
           p.avatar_path, 2, null::timestamptz, p.display_name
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
      and not private.is_blocked_between(auth.uid(), p.id)
      and (p.display_name ilike v_pattern
           or p.username::text ilike v_pattern
           or org.organization_name ilike v_pattern)
    union all
    select 'post'::text, po.id,
           left(regexp_replace(po.body, '\s+', ' ', 'g'), 90),
           coalesce(o2.name, au.display_name, 'Post'),
           null::text, 3, null::timestamptz,
           lpad((9999999999 - extract(epoch from po.created_at)::bigint)::text, 12, '0')
    from public.posts po
    left join public.organizations o2 on o2.id = po.organization_id
    left join public.profiles au on au.id = po.author_id
    where po.university_id = v_university
      and po.body ilike v_pattern
      and private.can_view_post(po.id)
    union all
    select 'yard_listing'::text, yl.id, yl.title,
           'The Yard · ' || case yl.exchange_type
             when 'sell' then '$' || to_char(yl.price_cents / 100.0, 'FM999999990.00')
             when 'free' then 'Free'
             when 'auction' then 'Auction · $' || to_char(coalesce(yl.current_bid_cents, yl.opening_bid_cents) / 100.0, 'FM999999990.00')
             when 'service_exchange' then 'Service exchange'
             else 'Trade' end,
           null::text, 4, null::timestamptz,
           lpad((9999999999 - extract(epoch from yl.published_at)::bigint)::text, 12, '0')
    from public.yard_listings yl
    where yl.university_id = v_university
      and yl.status = 'active'
      and (yl.exchange_type <> 'auction' or yl.auction_ends_at > now())
      and (yl.title ilike v_pattern or yl.description ilike v_pattern)
      and private.yard_listing_visible(yl.id, yl.university_id, yl.seller_id, yl.seller_kind, yl.status,
                                       yl.under_review_at)
  ) r
  order by r.grp, r.sort_time nulls last, r.sort_name, r.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;

-- alumni_hub: events under review are left out.
CREATE OR REPLACE FUNCTION public.alumni_hub()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      and e.under_review_at is null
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
$function$;

-- send_hype_man_picks: events under review are never picked.
CREATE OR REPLACE FUNCTION private.send_hype_man_picks(p_force boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  u record;
  m record;
  v_local timestamp;
  v_week date;
  v_sent integer := 0;
  v_body text;
begin
  for u in select un.id, un.timezone from public.universities un loop
    v_local := now() at time zone u.timezone;
    continue when not p_force and not (extract(isodow from v_local) = 1 and extract(hour from v_local) = 9);
    v_week := date_trunc('week', v_local)::date;
    for m in
      select p.id as user_id, picks.events
      from public.profiles p
      cross join lateral (
        select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'starts_at', x.starts_at)
                         order by x.starts_at) as events
        from (
          select e.id, e.title, e.starts_at
          from public.events e
          where e.university_id = u.id and e.status = 'published'
            and e.starts_at > now() and e.starts_at < now() + interval '7 days'
            and e.tags && array(select pi.interest_key from public.profile_interests pi
                                where pi.user_id = p.id)
            and e.created_by is distinct from p.id
            and private.event_audience_allows(p.id, u.id, e.host_kind, e.created_by)
            and not exists (select 1 from public.event_registrations er
                            where er.event_id = e.id and er.user_id = p.id)
            and not private.is_blocked_between(p.id, e.created_by)
            and e.under_review_at is null
          order by e.starts_at
          limit 3) x
      ) picks
      where p.university_id = u.id and p.verification_status = 'verified'
        and picks.events is not null
        and not exists (select 1 from private.hype_man_picks_sent s
                        where s.user_id = p.id and s.week_start = v_week)
    loop
      v_body := (m.events -> 0 ->> 'title') || ' ('
                || private.format_event_time((m.events -> 0 ->> 'starts_at')::timestamptz, u.id) || ')'
                || case jsonb_array_length(m.events)
                     when 1 then ' matches your interests.'
                     else ' and ' || (jsonb_array_length(m.events) - 1)::text || ' more '
                          || case when jsonb_array_length(m.events) = 2 then 'event' else 'events' end
                          || ' match your interests this week.' end;
      perform private.notify(m.user_id, 'hype_man', 'HYPE MAN picks for your week', v_body,
        jsonb_build_object(
          'route', case when jsonb_array_length(m.events) = 1
                        then '/events/' || (m.events -> 0 ->> 'id') else '/events' end,
          'event_ids', (select jsonb_agg(ev -> 'id') from jsonb_array_elements(m.events) ev)));
      insert into private.hype_man_picks_sent (user_id, week_start, event_count)
      values (m.user_id, v_week, jsonb_array_length(m.events));
      v_sent := v_sent + 1;
    end loop;
    delete from private.hype_man_picks_sent s where s.week_start < v_week - 60;
  end loop;
  return v_sent;
end;
$function$;

-- next_door_event_rows: shared events under review are left out.
CREATE OR REPLACE FUNCTION private.next_door_event_rows(p_school_id uuid, p_kind text, p_event_id uuid, p_radius_miles integer)
 RETURNS TABLE(kind text, id uuid, nearby_university_id uuid, university_name text, title text, description text, host_name text, starts_at timestamp with time zone, ends_at timestamp with time zone, time_zone text, location_name text, location_address text, image_path text, tags text[], going_count integer, like_count integer, liked boolean, source_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    and e.under_review_at is null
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
$function$;

-- yard_listing_bids: sellers see a blocked bidder as "Bidder n" (moderators still see names).
CREATE OR REPLACE FUNCTION public.yard_listing_bids(p_listing_id uuid)
 RETURNS TABLE(amount_cents integer, created_at timestamp with time zone, bidder_label text, is_mine boolean, is_leading boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_listing public.yard_listings;
  v_is_seller boolean;
begin
  select * into v_listing from public.yard_listings l where l.id = p_listing_id;
  if not found or not private.yard_listing_visible(v_listing.id, v_listing.university_id, v_listing.seller_id,
                                                   v_listing.seller_kind, v_listing.status, v_listing.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  v_is_seller := v_listing.seller_id = auth.uid() or private.yard_can_moderate(v_listing.university_id);
  return query
  with numbered as (
    select b.bidder_id, dense_rank() over (order by min(b.created_at)) as n
    from public.yard_bids b where b.listing_id = v_listing.id group by b.bidder_id
  ), ranked as (
    select b.*, row_number() over (order by b.amount_cents desc, b.created_at) as r
    from public.yard_bids b where b.listing_id = v_listing.id
  )
  select r.amount_cents, r.created_at,
         case when r.bidder_id = auth.uid() then 'You'
              when v_is_seller and (private.yard_can_moderate(v_listing.university_id)
                                    or not private.is_blocked_between(auth.uid(), r.bidder_id))
                then coalesce(nullif(p.display_name, ''), 'Member')
              else 'Bidder ' || n.n end,
         r.bidder_id = auth.uid(), r.r = 1
  from ranked r
  join numbered n on n.bidder_id = r.bidder_id
  left join public.profiles p on p.id = r.bidder_id
  order by r.amount_cents desc, r.created_at
  limit 50;
end;
$function$;

-- guard_user_block: 30 blocks a day (500 in total, unchanged).
CREATE OR REPLACE FUNCTION private.guard_user_block()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_university uuid := private.current_university_id();
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') and auth.uid() is null then
    return new;
  end if;
  new.blocker_id := auth.uid();
  new.created_at := now();
  if v_university is null or not private.has_permission('posts.view', v_university) then
    raise exception 'Only verified members can block' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p
                 where p.id = new.blocked_id and p.university_id = v_university) then
    raise exception 'That member isn''t at your university' using errcode = '23514';
  end if;
  if (select count(*) from public.user_blocks
      where blocker_id = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'You can block up to 30 members a day' using errcode = '54000';
  end if;
  if (select count(*) from public.user_blocks where blocker_id = auth.uid()) >= 500 then
    raise exception 'You can block up to 500 members' using errcode = '54000';
  end if;
  new.university_id := v_university;
  -- Blocking ends any Friend Finder connection or request between the two.
  delete from public.friend_connections c
  where (c.requester_id = new.blocker_id and c.addressee_id = new.blocked_id)
     or (c.requester_id = new.blocked_id and c.addressee_id = new.blocker_id);
  return new;
end;
$function$;

-- dashboard_overview: report queue counts events and HYPE MAN replies; active suspensions.
CREATE OR REPLACE FUNCTION public.dashboard_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          (select count(distinct private.report_target_key(r))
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
           where c.university_id = v_uni and c.status = 'pending') end,
      'member_suspensions', case when private.can_moderate_members(v_uni) then
          (select count(*) from public.member_suspensions s
           where s.university_id = v_uni and s.lifted_at is null
             and (s.ends_at is null or s.ends_at > now())) end
    )
  );
end;
$function$;
