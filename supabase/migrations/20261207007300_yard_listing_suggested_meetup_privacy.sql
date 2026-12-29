-- =============================================================================
-- 7300: The Yard, listing "Suggested meetup spot" privacy.
--
-- Jalen Martin, Dec 29, 2026 (approval card t257s1339, clarified in t258u):
--   "It should only be the general suggested pin locations initially on the app, if the seller
--    wants a specific meet up place on campus that pin is private."
--
-- How a listing's suggested meetup is stored today (no schema change needed to tell them apart):
--   * GENERAL: yard_listings.meetup_spot_id points at one of the campus's predefined
--     yard_meetup_spots (the spot chips in the listing form). The form clears the custom
--     fields when a spot is picked.
--   * SPECIFIC: the seller drops their own pin (meetup_latitude / meetup_longitude) and may
--     name it (meetup_place, free text). "Drop a map pin" in the listing form.
--
-- Rule enforced here:
--   * A SPECIFIC place (custom pin, exact coordinates, or free-text place) is private to the
--     seller, the confirmed buyer (offer accepted or completed) and Owners (read-only),
--     before and after the sale.
--   * A GENERAL predefined spot stays visible to everyone who can see the listing until the
--     sale is confirmed. Once confirmed (an offer is accepted or completed), it is hidden from
--     everyone except the seller, the confirmed buyer and Owners.
--   * Other students, signed-out users and University Admin moderators get null, so the app
--     simply leaves the spot out (the listing screens already render nothing when it is null).
--
-- Read paths covered:
--   * Direct table reads through the Data API: public.yard_listings becomes a view with the
--     same name, columns and types. The rows move to private.yard_listings (not exposed by the
--     Data API). The view masks the four meetup columns per viewer and repeats the table's
--     SELECT policy as its row filter. INSTEAD OF triggers pass inserts, updates and deletes
--     to the table as the caller, so the existing RLS policies, grants and guard triggers still
--     decide writes. Existing app builds that use select('*') keep working, and sellers still
--     load their own suggested spot when editing.
--   * public.yard_listing() (listing detail) and public.yard_browse() (browse/search).
--     yard_browse() also stops falling back to the free-text custom place name.
--   * Realtime: yard_listings is not in the supabase_realtime publication.
--   * public.export_my_data() returns only the caller's own listings.
-- =============================================================================

-- 1. Helpers ------------------------------------------------------------------
create or replace function private.yard_sale_confirmed(p_listing_id uuid, p_status public.yard_listing_status)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_status = 'completed'
      or exists (select 1 from public.yard_offers o
                 where o.listing_id = p_listing_id and o.status in ('accepted', 'completed'));
$$;

create or replace function private.yard_is_confirmed_buyer(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and exists (select 1 from public.yard_offers o
                 where o.listing_id = p_listing_id and o.buyer_id = auth.uid()
                   and o.status in ('accepted', 'completed'));
$$;

-- Seller, confirmed buyer, Owners, and trusted server roles (definer functions, service_role).
create or replace function private.yard_can_see_specific_meetup(p_listing_id uuid, p_seller_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_seller_id = auth.uid(), false)
      or private.is_app_owner()
      or private.yard_is_confirmed_buyer(p_listing_id);
$$;

create or replace function private.yard_can_see_general_spot(p_listing_id uuid, p_seller_id uuid,
                                                             p_status public.yard_listing_status)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.yard_can_see_specific_meetup(p_listing_id, p_seller_id)
      or not private.yard_sale_confirmed(p_listing_id, p_status);
$$;

-- The table's SELECT policy, reused as the view's row filter (a definer view bypasses RLS).
create or replace function private.yard_listing_row_visible(p_listing_id uuid, p_university_id uuid,
                                                            p_seller_id uuid, p_seller_kind text,
                                                            p_status public.yard_listing_status,
                                                            p_under_review_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_seller_id = (select auth.uid())
      or (p_status = 'active'
          and p_university_id = (select private.current_university_id())
          and coalesce(p_university_id = any ((select private.permission_universities('yard.view'))::uuid[]), false)
          and p_under_review_at is null
          and (p_seller_kind = 'school' or (select private.viewer_sees_member_events()))
          and not coalesce(p_seller_id = any ((select private.blocked_ids())::uuid[]), false)
          and not coalesce(p_seller_id = any ((select private.yard_restricted_ids((select private.current_university_id())))::uuid[]), false))
      or private.yard_listing_visible(p_listing_id, p_university_id, p_seller_id, p_seller_kind, p_status, p_under_review_at);
$$;

revoke all on function private.yard_sale_confirmed(uuid, public.yard_listing_status) from public, anon;
revoke all on function private.yard_is_confirmed_buyer(uuid) from public, anon;
revoke all on function private.yard_can_see_specific_meetup(uuid, uuid) from public, anon;
revoke all on function private.yard_can_see_general_spot(uuid, uuid, public.yard_listing_status) from public, anon;
revoke all on function private.yard_listing_row_visible(uuid, uuid, uuid, text, public.yard_listing_status, timestamptz) from public, anon;
grant execute on function private.yard_sale_confirmed(uuid, public.yard_listing_status) to authenticated, service_role;
grant execute on function private.yard_is_confirmed_buyer(uuid) to authenticated, service_role;
grant execute on function private.yard_can_see_specific_meetup(uuid, uuid) to authenticated, service_role;
grant execute on function private.yard_can_see_general_spot(uuid, uuid, public.yard_listing_status) to authenticated, service_role;
grant execute on function private.yard_listing_row_visible(uuid, uuid, uuid, text, public.yard_listing_status, timestamptz) to authenticated, service_role;

-- 2. Move the table out of the exposed schema ----------------------------------
alter table public.yard_listings set schema private;

-- Writes through the view run as the caller (security invoker triggers), so the caller needs
-- INSERT/UPDATE/DELETE on the table; RLS still applies. No SELECT: the rows, including the
-- private meetup columns, are only readable through the masking view. Because the caller cannot
-- SELECT the table, the triggers read the stored row back through the view (RETURNING needs
-- SELECT); the writer is the seller, who sees their own meetup columns unmasked.
grant insert, update, delete on private.yard_listings to authenticated;
revoke select on private.yard_listings from authenticated, anon, public;
-- UPDATE/DELETE ... WHERE id = ... needs SELECT on the id column only.
-- UPDATE/DELETE policies on yard_offers and yard_bids look up the listing's seller.
grant select (id, seller_id) on private.yard_listings to authenticated;

-- 3. public.yard_listings: masking view with the same name and columns -----------
create view public.yard_listings
with (security_barrier = true, security_invoker = false)
as
select l.id, l.university_id, l.seller_id, l.seller_kind, l.kind, l.category_id, l.exchange_type,
       l.title, l.description, l.condition, l.price_cents, l.trade_preference, l.service_terms,
       l.opening_bid_cents, l.bid_increment_cents, l.auction_ends_at, l.original_ends_at,
       l.current_bid_cents, l.bid_count, l.photo_paths,
       case when current_user not in ('authenticated', 'anon')
                 or private.yard_can_see_general_spot(l.id, l.seller_id, l.status)
            then l.meetup_spot_id end as meetup_spot_id,
       l.status, l.screening, l.rejection_reason, l.appeal_note, l.appealed_at, l.under_review_at,
       l.moderation_note, l.reviewed_by, l.reviewed_at, l.submitted_at, l.published_at, l.closed_at,
       l.created_at, l.updated_at, l.auction_reopen_count,
       case when current_user not in ('authenticated', 'anon')
                 or private.yard_can_see_specific_meetup(l.id, l.seller_id)
            then l.meetup_place end as meetup_place,
       case when current_user not in ('authenticated', 'anon')
                 or private.yard_can_see_specific_meetup(l.id, l.seller_id)
            then l.meetup_latitude end as meetup_latitude,
       case when current_user not in ('authenticated', 'anon')
                 or private.yard_can_see_specific_meetup(l.id, l.seller_id)
            then l.meetup_longitude end as meetup_longitude
from private.yard_listings l
where current_user not in ('authenticated', 'anon')
   or private.yard_listing_row_visible(l.id, l.university_id, l.seller_id, l.seller_kind, l.status,
                                       l.under_review_at);

comment on view public.yard_listings is
  'The Yard listings (spec §34–§37). Prices are listed prices; Get Active doesn''t process payments. View over private.yard_listings: a custom suggested meetup pin/place is shown only to the seller, the confirmed buyer and Owners; the predefined suggested spot is hidden from everyone else once the sale is confirmed.';

alter view public.yard_listings alter column id set default gen_random_uuid();
alter view public.yard_listings alter column seller_kind set default 'member'::text;
alter view public.yard_listings alter column bid_increment_cents set default 100;
alter view public.yard_listings alter column bid_count set default 0;
alter view public.yard_listings alter column photo_paths set default '{}'::text[];
alter view public.yard_listings alter column status set default 'draft'::public.yard_listing_status;
alter view public.yard_listings alter column screening set default '{}'::jsonb;
alter view public.yard_listings alter column created_at set default now();
alter view public.yard_listings alter column updated_at set default now();
alter view public.yard_listings alter column auction_reopen_count set default 0;

revoke all on public.yard_listings from public, anon, authenticated;
grant select, insert, update, delete on public.yard_listings to authenticated;
grant all on public.yard_listings to service_role;

-- 4. Writes through the view ---------------------------------------------------
create or replace function private.yard_listings_view_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row private.yard_listings;
  v_id uuid;
begin
  if tg_op = 'INSERT' then
    v_id := coalesce(new.id, gen_random_uuid());
    insert into private.yard_listings (
      id, university_id, seller_id, seller_kind, kind, category_id, exchange_type, title, description,
      condition, price_cents, trade_preference, service_terms, opening_bid_cents, bid_increment_cents,
      auction_ends_at, original_ends_at, current_bid_cents, bid_count, photo_paths, meetup_spot_id,
      status, screening, rejection_reason, appeal_note, appealed_at, under_review_at, moderation_note,
      reviewed_by, reviewed_at, submitted_at, published_at, closed_at, created_at, updated_at,
      auction_reopen_count, meetup_place, meetup_latitude, meetup_longitude)
    values (
      v_id, new.university_id, new.seller_id,
      coalesce(new.seller_kind, 'member'), new.kind, new.category_id, new.exchange_type, new.title,
      new.description, new.condition, new.price_cents, new.trade_preference, new.service_terms,
      new.opening_bid_cents, coalesce(new.bid_increment_cents, 100), new.auction_ends_at,
      new.original_ends_at, new.current_bid_cents, coalesce(new.bid_count, 0),
      coalesce(new.photo_paths, '{}'::text[]), new.meetup_spot_id,
      coalesce(new.status, 'draft'), coalesce(new.screening, '{}'::jsonb), new.rejection_reason,
      new.appeal_note, new.appealed_at, new.under_review_at, new.moderation_note, new.reviewed_by,
      new.reviewed_at, new.submitted_at, new.published_at, new.closed_at,
      coalesce(new.created_at, now()), coalesce(new.updated_at, now()),
      coalesce(new.auction_reopen_count, 0), new.meetup_place, new.meetup_latitude, new.meetup_longitude)
    ;
    select * into v_row from public.yard_listings v where v.id = v_id;
    return v_row;
  elsif tg_op = 'UPDATE' then
    update private.yard_listings l set
      id = new.id, university_id = new.university_id, seller_id = new.seller_id,
      seller_kind = new.seller_kind, kind = new.kind, category_id = new.category_id,
      exchange_type = new.exchange_type, title = new.title, description = new.description,
      condition = new.condition, price_cents = new.price_cents, trade_preference = new.trade_preference,
      service_terms = new.service_terms, opening_bid_cents = new.opening_bid_cents,
      bid_increment_cents = new.bid_increment_cents, auction_ends_at = new.auction_ends_at,
      original_ends_at = new.original_ends_at, current_bid_cents = new.current_bid_cents,
      bid_count = new.bid_count, photo_paths = new.photo_paths, meetup_spot_id = new.meetup_spot_id,
      status = new.status, screening = new.screening, rejection_reason = new.rejection_reason,
      appeal_note = new.appeal_note, appealed_at = new.appealed_at, under_review_at = new.under_review_at,
      moderation_note = new.moderation_note, reviewed_by = new.reviewed_by, reviewed_at = new.reviewed_at,
      submitted_at = new.submitted_at, published_at = new.published_at, closed_at = new.closed_at,
      created_at = new.created_at, updated_at = new.updated_at,
      auction_reopen_count = new.auction_reopen_count, meetup_place = new.meetup_place,
      meetup_latitude = new.meetup_latitude, meetup_longitude = new.meetup_longitude
    where l.id = old.id;
    if not found then
      return null;
    end if;
    select * into v_row from public.yard_listings v where v.id = new.id;
    if not found then
      return new;
    end if;
    return v_row;
  else
    delete from private.yard_listings l where l.id = old.id;
    if not found then
      return null;
    end if;
    return old;
  end if;
end;
$$;

revoke all on function private.yard_listings_view_write() from public, anon;
grant execute on function private.yard_listings_view_write() to authenticated, service_role;

create trigger yard_listings_view_insert instead of insert on public.yard_listings
  for each row execute function private.yard_listings_view_write();
create trigger yard_listings_view_update instead of update on public.yard_listings
  for each row execute function private.yard_listings_view_write();
create trigger yard_listings_view_delete instead of delete on public.yard_listings
  for each row execute function private.yard_listings_view_write();

-- 5. Helpers that take a listing row: their argument type followed the table into the private
--    schema, while callers read rows from the public.yard_listings view. Point them at the view's
--    row type (same columns). They only read id, title, seller and status fields.
drop function private.yard_listing_text(private.yard_listings);
create function private.yard_listing_text(p_listing public.yard_listings)
returns text
language sql
stable
set search_path = ''
as $$
  select concat_ws(' ', p_listing.title, p_listing.description, p_listing.trade_preference, p_listing.service_terms);
$$;

drop function private.assert_yard_participation(private.yard_listings);
create function private.assert_yard_participation(p_listing public.yard_listings)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_permission('yard.list', p_listing.university_id) then
    raise exception 'Your account can''t take part in The Yard' using errcode = '42501';
  end if;
  if not private.yard_listing_visible(p_listing.id, p_listing.university_id, p_listing.seller_id,
                                      p_listing.seller_kind, p_listing.status, p_listing.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if p_listing.seller_id = auth.uid() then
    raise exception 'This is your own listing' using errcode = '22023';
  end if;
  if private.yard_is_restricted(auth.uid(), p_listing.university_id) then
    raise exception 'Your Yard access is paused, so you can''t make offers or bids right now' using errcode = '42501';
  end if;
  if p_listing.status <> 'active' then
    raise exception 'This listing isn''t available any more' using errcode = '23514';
  end if;
end;
$$;

drop function private.yard_close_open_offers(private.yard_listings, text);
create function private.yard_close_open_offers(p_listing public.yard_listings, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer record;
begin
  for v_offer in
    update public.yard_offers
       set status = case when status = 'pending' then 'declined'::public.yard_offer_status else 'cancelled' end,
           closed_at = now()
     where listing_id = p_listing.id and status in ('pending', 'accepted')
    returning id, buyer_id
  loop
    perform private.notify(v_offer.buyer_id, 'yard', format('“%s” is no longer available', p_listing.title),
      p_reason, jsonb_build_object('route', '/yard/offers/' || v_offer.id));
  end loop;
end;
$$;

revoke all on function private.yard_listing_text(public.yard_listings) from public, anon, authenticated;
revoke all on function private.assert_yard_participation(public.yard_listings) from public, anon, authenticated;
revoke all on function private.yard_close_open_offers(public.yard_listings, text) from public, anon, authenticated;

-- 6. Listing detail: mask the suggested meetup per viewer -----------------------
CREATE OR REPLACE FUNCTION public.yard_listing(p_listing_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_l public.yard_listings;
  v_is_seller boolean;
  v_mod boolean;
  v_my_offer public.yard_offers;
  v_leader uuid;
begin
  select * into v_l from public.yard_listings where id = p_listing_id;
  if not found or not private.yard_listing_visible(v_l.id, v_l.university_id, v_l.seller_id, v_l.seller_kind,
                                                   v_l.status, v_l.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  v_is_seller := v_l.seller_id = auth.uid();
  v_mod := private.yard_can_moderate(v_l.university_id);
  select * into v_my_offer from public.yard_offers o
  where o.listing_id = v_l.id and o.buyer_id = auth.uid() order by o.created_at desc limit 1;
  select b.bidder_id into v_leader from public.yard_bids b
  where b.listing_id = v_l.id order by b.amount_cents desc, b.created_at limit 1;

  return (
    select jsonb_build_object(
      'id', v_l.id, 'university_id', v_l.university_id, 'kind', v_l.kind, 'exchange_type', v_l.exchange_type,
      'category_id', v_l.category_id, 'category_name', c.name, 'title', v_l.title, 'description', v_l.description,
      'condition', v_l.condition, 'price_cents', v_l.price_cents, 'trade_preference', v_l.trade_preference,
      'service_terms', v_l.service_terms, 'opening_bid_cents', v_l.opening_bid_cents,
      'bid_increment_cents', v_l.bid_increment_cents, 'auction_ends_at', v_l.auction_ends_at,
      'original_ends_at', v_l.original_ends_at, 'current_bid_cents', v_l.current_bid_cents,
      'bid_count', v_l.bid_count, 'photo_paths', to_jsonb(v_l.photo_paths), 'status', v_l.status,
      'published_at', v_l.published_at, 'created_at', v_l.created_at,
      'under_review', v_l.under_review_at is not null,
      'auction_reopen_count', v_l.auction_reopen_count,
      -- General predefined spot: everyone until the sale is confirmed, then seller, buyer, Owners.
      'meetup_spot', case when s.id is null
                            or not private.yard_can_see_general_spot(v_l.id, v_l.seller_id, v_l.status)
                          then null else jsonb_build_object(
          'id', s.id, 'name', s.name, 'details', s.details, 'latitude', s.latitude, 'longitude', s.longitude,
          'radius_m', s.radius_m) end,
      -- Specific custom pin / place: seller, confirmed buyer and Owners only.
      'meetup_place', case when private.yard_can_see_specific_meetup(v_l.id, v_l.seller_id)
                           then v_l.meetup_place end,
      'meetup_latitude', case when private.yard_can_see_specific_meetup(v_l.id, v_l.seller_id)
                              then v_l.meetup_latitude end,
      'meetup_longitude', case when private.yard_can_see_specific_meetup(v_l.id, v_l.seller_id)
                               then v_l.meetup_longitude end,
      'seller', jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.display_name, ''), 'Member'),
          'account_type', p.account_type, 'verified', p.verification_status = 'verified',
          'graduation_year', p.graduation_year),
      'viewer', jsonb_build_object(
          'is_seller', v_is_seller, 'can_moderate', v_mod,
          'restricted', private.yard_is_restricted(auth.uid(), v_l.university_id),
          'barred', exists (select 1 from private.yard_auction_barred ab where ab.listing_id = v_l.id and ab.user_id = auth.uid()),
          'can_take_part', private.has_permission('yard.list', v_l.university_id),
          'is_leading_bidder', v_leader is not null and v_leader = auth.uid(),
          'my_offer', case when v_my_offer.id is null then null else jsonb_build_object(
              'id', v_my_offer.id, 'kind', v_my_offer.kind, 'status', v_my_offer.status,
              'meetup_at', v_my_offer.meetup_at, 'offer_text', v_my_offer.offer_text) end),
      -- Seller and moderators only
      'screening', case when v_is_seller or v_mod then v_l.screening end,
      'rejection_reason', case when v_is_seller or v_mod then v_l.rejection_reason end,
      'appealed', v_l.appealed_at is not null,
      'moderation_note', case when v_is_seller or v_mod then v_l.moderation_note end,
      'pending_offers', case when v_is_seller then
          (select count(*) from public.yard_offers o where o.listing_id = v_l.id and o.status = 'pending') end)
    from public.yard_categories c
    left join public.yard_meetup_spots s on s.id = v_l.meetup_spot_id
    left join public.profiles p on p.id = v_l.seller_id
    where c.id = v_l.category_id);
end;
$function$;

-- 7. Browse/search: only the general predefined spot name ------------------------
CREATE OR REPLACE FUNCTION public.yard_browse(p_query text DEFAULT NULL::text, p_exchange_type yard_exchange_type DEFAULT NULL::yard_exchange_type, p_kind yard_listing_kind DEFAULT NULL::yard_listing_kind, p_category_id uuid DEFAULT NULL::uuid, p_sort text DEFAULT 'newest'::text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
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
         l.auction_ends_at, l.photo_paths[1],
         case when private.yard_can_see_general_spot(l.id, l.seller_id, l.status) then s.name end,
         l.seller_id,
         coalesce(nullif(p.display_name, ''), 'Member'), p.account_type, l.published_at
  from public.yard_listings l
  join public.yard_categories c on c.id = l.category_id
  left join public.yard_meetup_spots s on s.id = l.meetup_spot_id
  left join public.profiles p on p.id = l.seller_id
  where l.university_id = v_university
    and l.status = 'active'
    and (l.exchange_type <> 'auction' or l.auction_ends_at > now())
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
