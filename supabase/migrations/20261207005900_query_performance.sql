-- =============================================================================
-- 5900: Phase 14 — query performance (spec §50 "Efficient database queries").
--
-- Found by load-testing a local copy with 6,000 members, 4,000 events, 30,000 posts and
-- 150,000 likes: row-level security policies called private.has_permission(..., row.university_id)
-- and private.is_blocked_between(auth.uid(), row.author) once PER ROW. A 20-post page took about
-- 6 s, the For You feed 4.4 s and campus search 28 s.
--
-- Fix, with the same rules:
--   * private.permission_universities(permission) works out once per query which universities
--     the viewer holds a permission at (it calls has_permission for each candidate university, so
--     the answer is identical), and policies compare row.university_id against that list.
--   * private.blocked_ids() lists everyone blocked in either direction once per query, and
--     policies check the row's member against that list.
--   * search_campus works out permissions and blocks once per search instead of per row.
-- Only SELECT policies change; who can see what does not change.
-- =============================================================================

create or replace function private.permission_universities(p_permission text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct c.u), '{}')
  from (
    select p.university_id as u from public.profiles p where p.id = auth.uid()
    union
    select ua.university_id from public.university_admins ua
     where ua.user_id = auth.uid() and ua.revoked_at is null
    union
    select g.university_id from public.user_permission_grants g where g.user_id = auth.uid()
  ) c
  where c.u is not null
    and private.has_permission(p_permission, c.u);
$$;

comment on function private.permission_universities(text) is
  'Universities where the signed-in user holds the permission: exactly the set where '
  'private.has_permission(permission, university) is true. Used by RLS policies so the check '
  'runs once per query instead of once per row.';

revoke all on function private.permission_universities(text) from public;
grant execute on function private.permission_universities(text) to authenticated, service_role;

create or replace function private.blocked_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct s.id), '{}')
  from (
    select b.blocked_id as id from public.user_blocks b where b.blocker_id = auth.uid()
    union
    select b.blocker_id from public.user_blocks b where b.blocked_id = auth.uid()
  ) s;
$$;

comment on function private.blocked_ids() is
  'Members blocked in either direction with the signed-in user (same rule as '
  'private.is_blocked_between(auth.uid(), x)), worked out once per query.';

revoke all on function private.blocked_ids() from public;
grant execute on function private.blocked_ids() to authenticated, service_role;

create or replace function private.yard_restricted_ids(p_university_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct r.user_id), '{}')
  from public.yard_restrictions r
  where r.university_id = p_university_id
    and r.lifted_at is null
    and (r.ends_at is null or r.ends_at > now());
$$;

comment on function private.yard_restricted_ids(uuid) is
  'Members with a current Yard restriction at the university (same rule as private.yard_is_restricted).';

revoke all on function private.yard_restricted_ids(uuid) from public;
grant execute on function private.yard_restricted_ids(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- SELECT policies: same conditions, per-query instead of per-row checks.
-- -----------------------------------------------------------------------------

alter policy "Authorized admins can read their university audit log" on public.audit_log
  using ((COALESCE(university_id = ANY ((SELECT private.permission_universities('audit_log.view'::text))::uuid[]), false)));

alter policy "Members see organizations they may see; managers see theirs" on public.organizations
  using ((((status = 'active'::text) AND (COALESCE(organizations.university_id = ANY ((SELECT private.permission_universities('events.view'::text))::uuid[]), false)) AND ((kind = 'university'::event_host_kind) OR ( SELECT private.viewer_sees_member_events() AS viewer_sees_member_events))) OR (owner_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.can_manage_org(organizations.id) AS can_manage_org)));

alter policy "Next Door members and admins see nearby universities" on public.nearby_universities
  using (((COALESCE(nearby_universities.university_id = ANY ((SELECT private.permission_universities('community.next_door'::text))::uuid[]), false)) OR (COALESCE(nearby_universities.university_id = ANY ((SELECT private.permission_universities('university.manage_settings'::text))::uuid[]), false))));

alter policy "Next Door members see external listings; admins manage them" on public.external_events
  using ((((COALESCE(external_events.university_id = ANY ((SELECT private.permission_universities('community.next_door'::text))::uuid[]), false)) AND (cancelled_at IS NULL)) OR (COALESCE(external_events.university_id = ANY ((SELECT private.permission_universities('university.manage_settings'::text))::uuid[]), false))));

alter policy "Members see posts they may see" on public.posts
  using (((author_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(posts.university_id = ANY ((SELECT private.permission_universities('posts.moderate'::text))::uuid[]), false)) OR ((COALESCE(posts.university_id = ANY ((SELECT private.permission_universities('posts.view'::text))::uuid[]), false)) AND ((audience = 'university'::event_host_kind) OR ( SELECT private.viewer_sees_member_events() AS viewer_sees_member_events)) AND ((organization_id IS NULL) OR ( SELECT private.can_view_org(posts.organization_id) AS can_view_org)) AND (under_review_at IS NULL) AND (NOT COALESCE(author_id = ANY ((SELECT private.blocked_ids())::uuid[]), false)))));

alter policy "Members see their own HYPE MAN requests; audit viewers see thei" on public.hype_man_requests
  using (((user_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(hype_man_requests.university_id = ANY ((SELECT private.permission_universities('audit_log.view'::text))::uuid[]), false))));

alter policy "Yard members see their campus meetup spots" on public.yard_meetup_spots
  using ((COALESCE(yard_meetup_spots.university_id = ANY ((SELECT private.permission_universities('yard.view'::text))::uuid[]), false)));

alter policy "Attendance is visible to the member, the host and authorized st" on public.event_attendance
  using ((((user_id = ( SELECT auth.uid() AS uid)) AND (COALESCE(university_id = ANY ((SELECT private.permission_universities('attendance.view_own'::text))::uuid[]), false))) OR ((COALESCE(university_id = ANY ((SELECT private.permission_universities('attendance.view_own_events'::text))::uuid[]), false)) AND (EXISTS ( SELECT 1
   FROM events e
  WHERE ((e.id = event_attendance.event_id) AND ((e.created_by = ( SELECT auth.uid() AS uid)) OR ((e.organization_id IS NOT NULL) AND private.can_manage_org(e.organization_id)))))) AND (NOT COALESCE(user_id = ANY ((SELECT private.blocked_ids())::uuid[]), false))) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('attendance.view_university'::text))::uuid[]), false))));

alter policy "Members read announcements meant for them" on public.university_announcements
  using ((((withdrawn_at IS NULL) AND private.viewer_in_announcement_audience(university_id, audience)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('announcements.send'::text))::uuid[]), false))));

alter policy "Members see published events at their university" on public.events
  using ((((status <> 'draft'::event_status) AND (COALESCE(events.university_id = ANY ((SELECT private.permission_universities('events.view'::text))::uuid[]), false)) AND ((host_kind = 'university'::event_host_kind) OR ( SELECT private.viewer_sees_member_events() AS viewer_sees_member_events)) AND ((under_review_at IS NULL AND (host_kind = 'university'::event_host_kind OR created_by IS NULL OR NOT COALESCE(created_by = ANY ((SELECT private.blocked_ids())::uuid[]), false))) OR private.event_visible_to_viewer(id, host_kind, created_by, under_review_at))) OR (created_by = ( SELECT auth.uid() AS uid)) OR (COALESCE(events.university_id = ANY ((SELECT private.permission_universities('events.manage_any'::text))::uuid[]), false)) OR ((organization_id IS NOT NULL) AND ( SELECT private.can_manage_org(events.organization_id) AS can_manage_org)) OR ((status <> 'draft'::event_status) AND ( SELECT private.can_moderate_reports(events.university_id) AS can_moderate_reports))));

alter policy "Members see their own registrations; managers see their events'" on public.event_registrations
  using (((user_id = ( SELECT auth.uid() AS uid)) OR ((EXISTS ( SELECT 1
   FROM events e
  WHERE ((e.id = event_registrations.event_id) AND (( SELECT private.can_manage_event(e.created_by, e.university_id) AS can_manage_event) OR ((e.organization_id IS NOT NULL) AND ( SELECT private.can_manage_org(e.organization_id) AS can_manage_org)))))) AND ((COALESCE(event_registrations.university_id = ANY ((SELECT private.permission_universities('events.manage_any'::text))::uuid[]), false)) OR (NOT COALESCE(user_id = ANY ((SELECT private.blocked_ids())::uuid[]), false))))));

alter policy "Members read profiles they may see" on public.profiles
  using (((id = ( SELECT auth.uid() AS uid)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('users.manage'::text))::uuid[]), false)) OR ((verification_status = 'verified'::verification_status) AND (university_id = ( SELECT private.current_university_id() AS current_university_id)) AND (COALESCE(university_id = ANY ((SELECT private.permission_universities('posts.view'::text))::uuid[]), false)) AND (NOT COALESCE(id = ANY ((SELECT private.blocked_ids())::uuid[]), false)))));

alter policy "Members see their own interests and visible members' interests" on public.profile_interests
  using (((user_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = profile_interests.user_id) AND (p.verification_status = 'verified'::verification_status) AND (p.university_id = ( SELECT private.current_university_id() AS current_university_id)) AND (COALESCE(p.university_id = ANY ((SELECT private.permission_universities('posts.view'::text))::uuid[]), false)) AND (NOT COALESCE(p.id = ANY ((SELECT private.blocked_ids())::uuid[]), false)))))));

alter policy "Applicants and authorized reviewers read applications" on public.active_member_applications
  using (((applicant_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('applications.review_active_member'::text))::uuid[]), false))));

alter policy "active_member_memberships_select" on public.active_member_memberships
  using (((user_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('users.manage'::text))::uuid[]), false))));

alter policy "alumni_memberships_select" on public.alumni_memberships
  using (((user_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('users.manage'::text))::uuid[]), false))));

alter policy "alumni_profiles_select" on public.alumni_profiles
  using (((user_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('users.manage'::text))::uuid[]), false))));

alter policy "Members see their own admin assignments; admins see their unive" on public.university_admins
  using (((user_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('roles.manage'::text))::uuid[]), false))));

alter policy "Email rules are visible; admins see their university's" on public.university_email_rules
  using (((EXISTS ( SELECT 1
   FROM universities u
  WHERE ((u.id = university_email_rules.university_id) AND u.is_active))) OR (COALESCE(university_email_rules.university_id = ANY ((SELECT private.permission_universities('university.manage_settings'::text))::uuid[]), false))));

alter policy "Members see their own grants; admins see their university's" on public.user_permission_grants
  using (((user_id = ( SELECT auth.uid() AS uid)) OR (COALESCE(university_id = ANY ((SELECT private.permission_universities('roles.manage'::text))::uuid[]), false))));

-- The Yard: active listings anyone at the school may see are checked with per-query values; every
-- other row still goes through the full private.yard_listing_visible check (same result).
alter policy "Members see Yard listings they may see" on public.yard_listings
  using ((seller_id = ( SELECT auth.uid() AS uid))
    OR ((status = 'active'::yard_listing_status)
        AND (university_id = ( SELECT private.current_university_id() AS current_university_id))
        AND COALESCE(university_id = ANY ((SELECT private.permission_universities('yard.view'::text))::uuid[]), false)
        AND (under_review_at IS NULL)
        AND ((seller_kind = 'school'::text) OR ( SELECT private.viewer_sees_member_events() AS viewer_sees_member_events))
        AND NOT COALESCE(seller_id = ANY ((SELECT private.blocked_ids())::uuid[]), false)
        AND NOT COALESCE(seller_id = ANY ((SELECT private.yard_restricted_ids(( SELECT private.current_university_id() AS current_university_id)))::uuid[]), false))
    OR private.yard_listing_visible(id, university_id, seller_id, seller_kind, status, under_review_at));

-- -----------------------------------------------------------------------------
-- Campus search: permissions and blocks once per search.
-- -----------------------------------------------------------------------------

create or replace function public.search_campus(p_query text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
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
  v_events_view boolean;
  v_posts_view  boolean;
  v_posts_mod   boolean;
  v_blocked     uuid[];
  v_yard_view   boolean;
  v_restricted  uuid[];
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
  -- Phase 14: permission and block checks are worked out once per search, not once per row.
  v_events_view := private.has_permission('events.view', v_university);
  v_posts_view  := private.has_permission('posts.view', v_university);
  v_posts_mod   := private.has_permission('posts.moderate', v_university);
  v_blocked     := private.blocked_ids();
  v_yard_view   := private.has_permission('yard.view', v_university);
  v_restricted  := private.yard_restricted_ids(v_university);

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
      and (e.host_kind = 'university' or not coalesce(e.created_by = any(v_blocked), false))
      and v_events_view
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
      and v_events_view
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
      and not coalesce(p.id = any(v_blocked), false)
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
      and (po.author_id = auth.uid()
           or v_posts_mod
           or (v_posts_view
               and (po.audience = 'university' or v_member_evts)
               and (po.organization_id is null or private.can_view_org(po.organization_id))
               and po.under_review_at is null
               and not coalesce(po.author_id = any(v_blocked), false)))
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
      and ((v_yard_view
            and yl.under_review_at is null
            and (yl.seller_kind = 'school' or v_member_evts)
            and not coalesce(yl.seller_id = any(v_blocked), false)
            and not coalesce(yl.seller_id = any(v_restricted), false))
           or private.yard_listing_visible(yl.id, yl.university_id, yl.seller_id, yl.seller_kind, yl.status,
                                           yl.under_review_at))
  ) r
  order by r.grp, r.sort_time nulls last, r.sort_name, r.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;

-- -----------------------------------------------------------------------------
-- The Yard browse: same idea.
-- -----------------------------------------------------------------------------

create or replace function public.yard_browse(p_query text DEFAULT NULL::text, p_exchange_type yard_exchange_type DEFAULT NULL::yard_exchange_type, p_kind yard_listing_kind DEFAULT NULL::yard_listing_kind, p_category_id uuid DEFAULT NULL::uuid, p_sort text DEFAULT 'newest'::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, title text, kind yard_listing_kind, exchange_type yard_exchange_type, category_id uuid, category_name text, condition yard_item_condition, price_cents integer, trade_preference text, opening_bid_cents integer, current_bid_cents integer, bid_count integer, auction_ends_at timestamp with time zone, photo_path text, meetup_spot_name text, seller_id uuid, seller_name text, seller_account_type account_type, published_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_university uuid := private.current_university_id();
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
  v_member_evts boolean := private.viewer_sees_member_events();
  v_blocked     uuid[]  := private.blocked_ids();
  v_restricted  uuid[]  := private.yard_restricted_ids(v_university);
begin
  if not private.has_permission('yard.view', v_university) then
    raise exception 'Your account can''t browse The Yard' using errcode = '42501';
  end if;
  if p_sort not in ('newest', 'ending_soon', 'price_low', 'price_high') then
    raise exception 'Unknown sort' using errcode = '22023';
  end if;
  return query
  select l.id, l.title, l.kind, l.exchange_type, l.category_id, c.name, l.condition,
         l.price_cents, l.trade_preference, l.opening_bid_cents, l.current_bid_cents, l.bid_count,
         l.auction_ends_at, l.photo_paths[1], s.name, l.seller_id,
         coalesce(nullif(p.display_name, ''), 'Member'), p.account_type, l.published_at
  from public.yard_listings l
  join public.yard_categories c on c.id = l.category_id
  left join public.yard_meetup_spots s on s.id = l.meetup_spot_id
  left join public.profiles p on p.id = l.seller_id
  where l.university_id = v_university
    and l.status = 'active'
    and (l.exchange_type <> 'auction' or l.auction_ends_at > now())
    -- Phase 14: the common case (an active listing anyone at the school may see) is checked with
    -- values worked out once per call; anything else falls back to the full per-listing check.
    and ((l.under_review_at is null
          and (l.seller_kind = 'school' or v_member_evts)
          and not coalesce(l.seller_id = any(v_blocked), false)
          and not coalesce(l.seller_id = any(v_restricted), false))
         or private.yard_listing_visible(l.id, l.university_id, l.seller_id, l.seller_kind, l.status, l.under_review_at))
    and (p_exchange_type is null or l.exchange_type = p_exchange_type)
    and (p_kind is null or l.kind = p_kind)
    and (p_category_id is null or l.category_id = p_category_id)
    and (v_q is null
         or l.title ilike private.like_pattern(v_q)
         or l.description ilike private.like_pattern(v_q)
         or c.name ilike private.like_pattern(v_q)
         or to_tsvector('english', l.title || ' ' || l.description) @@ websearch_to_tsquery('english', v_q))
  order by
    case when p_sort = 'ending_soon' then coalesce(l.auction_ends_at, 'infinity'::timestamptz) end asc,
    case when p_sort = 'price_low' then coalesce(l.price_cents, l.current_bid_cents, l.opening_bid_cents, 0) end asc,
    case when p_sort = 'price_high' then coalesce(l.price_cents, l.current_bid_cents, l.opening_bid_cents, 0) end desc,
    l.published_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;
