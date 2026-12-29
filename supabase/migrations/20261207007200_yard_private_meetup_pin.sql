-- =============================================================================
-- 7200: The Yard, the meetup pin is private once a sale is confirmed.
--
-- Owner request (Dec 29, 2026): once an item on The Yard is confirmed sold, the meetup pin
-- is private and only the buyer and the seller can see it.
--
-- The seller sets the meetup pin (name, coordinates, check-in radius, suggested spot) on the
-- offer when accepting it (public.yard_respond_offer). Until now:
--   * any Yard moderator (university admins hold yard.moderate / moderation.manage) could read
--     those columns straight from public.yard_offers through the Data API, because the SELECT
--     policy lets moderators see their university's offers;
--   * public.yard_listing_offers() returned the meetup place name and spot id to moderators;
--   * the 'yard.offer_accepted' audit entry stored the place name and spot id, and university
--     admins can read their university's audit log.
--
-- Fix:
--   1. Column privileges: signed-in users keep SELECT on every yard_offers column except the
--      meetup location columns (meetup_spot_id, meetup_place, meetup_latitude,
--      meetup_longitude, meetup_radius_m). Direct table reads can no longer return the pin to
--      anyone, moderators included. The pin is only served by SECURITY DEFINER functions that
--      check who is asking (public.yard_offer for the buyer and the seller).
--   2. public.yard_listing_offers(): the meetup place name and spot id are returned to the
--      seller only. Moderators who are not the seller get null.
--   3. public.yard_respond_offer(): the audit entry no longer records the meetup place or spot.
--      Existing 'yard.offer_accepted' entries lose those two keys.
--   4. Owners (private.is_app_owner()) keep full read access, per the Dec 24-25 owner decision,
--      through public.yard_offer() and public.yard_listing_offers(). Owners who are not part of
--      the exchange are marked with viewer_role = 'owner'.
--
-- Unchanged: the optional "Suggested meetup spot" a seller adds to a listing
-- (yard_listings.meetup_spot_id / meetup_place / coordinates) stays visible to everyone who can
-- see the listing, before and after a sale. Notifications about a meetup only go to the buyer
-- and the seller, and push payloads carry no place or coordinates.
-- =============================================================================

-- 1. Column privileges on public.yard_offers -----------------------------------
revoke select on public.yard_offers from authenticated;
grant select (id, listing_id, university_id, buyer_id, kind, status, offer_text, amount_cents,
              meetup_at, seller_arrived_at, buyer_arrived_at, responded_at, closed_at,
              created_at, updated_at)
  on public.yard_offers to authenticated;
revoke select (meetup_spot_id, meetup_place, meetup_latitude, meetup_longitude, meetup_radius_m)
  on public.yard_offers from anon;

comment on column public.yard_offers.meetup_latitude is
  'Meetup pin latitude set by the seller when accepting. Private: not selectable through the Data API; served only by public.yard_offer() to the buyer, the seller and Owners.';
comment on column public.yard_offers.meetup_longitude is
  'Meetup pin longitude set by the seller when accepting. Private: not selectable through the Data API; served only by public.yard_offer() to the buyer, the seller and Owners.';
comment on column public.yard_offers.meetup_place is
  'Where the seller set the meetup: a name for the dropped pin or the suggested spot. Always on campus. Private: served only to the buyer, the seller and Owners.';

-- 2. Seller's offer list: meetup place only for the seller (or an Owner) ---------
create or replace function public.yard_listing_offers(p_listing_id uuid)
returns table (id uuid, kind public.yard_offer_kind, status public.yard_offer_status, offer_text text,
               amount_cents integer, buyer_id uuid, buyer_name text, buyer_account_type public.account_type,
               meetup_spot_id uuid, meetup_spot_name text, meetup_at timestamptz,
               seller_arrived_at timestamptz, buyer_arrived_at timestamptz, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_seller boolean;
  v_see_pin boolean;
begin
  select l.seller_id = auth.uid() into v_seller
  from public.yard_listings l
  where l.id = p_listing_id
    and (l.seller_id = auth.uid() or private.yard_can_moderate(l.university_id));
  if not found then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  v_see_pin := coalesce(v_seller, false) or private.is_app_owner();
  return query
  select o.id, o.kind, o.status, o.offer_text, o.amount_cents, o.buyer_id,
         coalesce(nullif(p.display_name, ''), 'Member'), p.account_type,
         case when v_see_pin then o.meetup_spot_id end,
         case when v_see_pin then coalesce(o.meetup_place, s.name) end,
         o.meetup_at,
         o.seller_arrived_at, o.buyer_arrived_at, o.created_at
  from public.yard_offers o
  left join public.profiles p on p.id = o.buyer_id
  left join public.yard_meetup_spots s on s.id = o.meetup_spot_id
  where o.listing_id = p_listing_id
  order by (o.status = 'accepted') desc, (o.status = 'pending') desc, o.created_at;
end;
$$;

-- 3. One offer / meetup: buyer, seller, and Owners -----------------------------
create or replace function public.yard_offer(p_offer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_o public.yard_offers;
  v_l public.yard_listings;
  v_is_seller boolean;
  v_is_buyer boolean;
  v_is_owner boolean;
begin
  select * into v_o from public.yard_offers where id = p_offer_id;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_l from public.yard_listings where id = v_o.listing_id;
  v_is_seller := coalesce(v_l.seller_id = auth.uid(), false);
  v_is_buyer := coalesce(v_o.buyer_id = auth.uid(), false);
  v_is_owner := private.is_app_owner();
  if not v_is_seller and not v_is_buyer and not v_is_owner then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  return (
    select jsonb_build_object(
      'id', v_o.id, 'kind', v_o.kind, 'status', v_o.status, 'offer_text', v_o.offer_text,
      'amount_cents', v_o.amount_cents, 'meetup_at', v_o.meetup_at, 'created_at', v_o.created_at,
      'seller_arrived_at', v_o.seller_arrived_at, 'buyer_arrived_at', v_o.buyer_arrived_at,
      'is_seller', v_is_seller,
      'viewer_role', case when v_is_seller then 'seller' when v_is_buyer then 'buyer' else 'owner' end,
      'listing', jsonb_build_object('id', v_l.id, 'title', v_l.title, 'status', v_l.status,
          'exchange_type', v_l.exchange_type, 'kind', v_l.kind, 'price_cents', v_l.price_cents,
          'photo_path', v_l.photo_paths[1],
          'removed', v_l.status = 'removed'),
      'other', jsonb_build_object('name', coalesce(nullif(op.display_name, ''), 'Member'),
          'account_type', op.account_type),
      'meetup_spot', case when v_o.meetup_latitude is null then null else jsonb_build_object(
          'id', v_o.meetup_spot_id, 'name', coalesce(v_o.meetup_place, s.name, 'Meetup pin'),
          'details', coalesce(s.details, ''), 'latitude', v_o.meetup_latitude,
          'longitude', v_o.meetup_longitude, 'radius_m', coalesce(v_o.meetup_radius_m, 75)) end)
    from (select 1) one
    left join public.profiles op on op.id = case when v_is_seller then v_o.buyer_id else v_l.seller_id end
    left join public.yard_meetup_spots s on s.id = v_o.meetup_spot_id);
end;
$$;

-- 4. Audit log: stop recording the meetup place ---------------------------------
CREATE OR REPLACE FUNCTION public.yard_respond_offer(p_offer_id uuid, p_accept boolean, p_meetup_spot_id uuid DEFAULT NULL::uuid, p_meetup_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_meetup_latitude double precision DEFAULT NULL::double precision, p_meetup_longitude double precision DEFAULT NULL::double precision, p_meetup_place text DEFAULT NULL::text, p_meetup_radius_m integer DEFAULT NULL::integer)
 RETURNS yard_offer_status
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_offer public.yard_offers;
  v_listing public.yard_listings;
  v_spot public.yard_meetup_spots;
  v_uni public.universities;
  v_lat double precision;
  v_lng double precision;
  v_place text;
  v_radius integer;
  v_dist double precision;
begin
  select * into v_offer from public.yard_offers where id = p_offer_id for update;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_listing from public.yard_listings where id = v_offer.listing_id for update;
  if v_listing.seller_id is distinct from auth.uid() then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  if v_offer.status <> 'pending' then
    raise exception 'This offer was already answered' using errcode = '23514';
  end if;

  if not coalesce(p_accept, false) then
    update public.yard_offers set status = 'declined', responded_at = now(), closed_at = now() where id = v_offer.id;
    if v_offer.kind = 'auction_win' then
      update public.yard_listings set status = 'ended', closed_at = now() where id = v_listing.id;
      perform private.notify(v_offer.buyer_id, 'yard', format('Auction win cancelled: %s', v_listing.title),
        'The seller cancelled this auction win and ended the listing. Nothing is owed.',
        jsonb_build_object('route', '/yard/offers/' || v_offer.id));
    else
      perform private.notify(v_offer.buyer_id, 'yard', format('Offer declined: %s', v_listing.title),
        'The seller passed on this one. Keep looking around The Yard.',
        jsonb_build_object('route', '/yard/offers/' || v_offer.id));
    end if;
    perform private.write_audit(v_listing.university_id, 'yard.offer_declined', 'yard_offers', v_offer.id::text,
      jsonb_build_object('listing_id', v_listing.id));
    return 'declined';
  end if;

  if private.yard_is_restricted(auth.uid(), v_listing.university_id) then
    raise exception 'Your Yard access is paused' using errcode = '42501';
  end if;
  if not (v_listing.status = 'active' or (v_offer.kind = 'auction_win' and v_listing.status = 'reserved')) then
    raise exception 'This listing isn''t available any more' using errcode = '23514';
  end if;
  if v_listing.under_review_at is not null then
    raise exception 'This listing is under review' using errcode = '23514';
  end if;
  if p_meetup_spot_id is not null then
    select * into v_spot from public.yard_meetup_spots s
    where s.id = p_meetup_spot_id and s.university_id = v_listing.university_id and s.is_active;
    if not found then
      raise exception 'Choose one of your campus''s suggested spots, or drop a pin' using errcode = '23514';
    end if;
    v_lat := v_spot.latitude; v_lng := v_spot.longitude; v_place := v_spot.name; v_radius := v_spot.radius_m;
  else
    v_lat := p_meetup_latitude; v_lng := p_meetup_longitude;
    if v_lat is null or v_lng is null then
      raise exception 'Drop a pin on the map where you''ll meet on campus, or pick a suggested spot' using errcode = '22023';
    end if;
    if v_lat not between -90 and 90 or v_lng not between -180 and 180 then
      raise exception 'That location isn''t valid' using errcode = '22023';
    end if;
    v_place := btrim(coalesce(p_meetup_place, ''));
    if char_length(v_place) not between 3 and 80 then
      raise exception 'Name the meetup place in 3 to 80 characters, like “Library front steps”' using errcode = '22023';
    end if;
    if private.yard_screen(v_place) ->> 'risk' = 'high' then
      raise exception 'That place name isn''t allowed' using errcode = '23514';
    end if;
    v_radius := coalesce(p_meetup_radius_m, 75);
    if v_radius not between 25 and 200 then
      raise exception 'The check-in radius is 25 to 200 m' using errcode = '22023';
    end if;
  end if;
  select * into v_uni from public.universities u where u.id = v_listing.university_id;
  if v_uni.latitude is null or v_uni.longitude is null then
    raise exception 'Your campus location isn''t set yet, so meetups can''t be scheduled' using errcode = '23514';
  end if;
  v_dist := private.distance_m(v_uni.latitude::double precision, v_uni.longitude::double precision, v_lat, v_lng);
  if v_dist > v_uni.yard_boundary_m then
    raise exception 'Meetups must be on campus. That pin is % m from the campus centre and the campus boundary is % m.',
      round(v_dist), v_uni.yard_boundary_m using errcode = '23514';
  end if;
  if p_meetup_at is null or p_meetup_at < now() + interval '10 minutes' or p_meetup_at > now() + interval '14 days' then
    raise exception 'Pick a meetup time between 10 minutes and 14 days from now' using errcode = '22023';
  end if;

  update public.yard_offers
     set status = 'accepted', responded_at = now(), meetup_spot_id = p_meetup_spot_id, meetup_at = p_meetup_at,
         meetup_place = v_place, meetup_latitude = v_lat, meetup_longitude = v_lng, meetup_radius_m = v_radius
   where id = v_offer.id;
  update public.yard_listings set status = 'reserved' where id = v_listing.id;
  perform private.notify(v_offer.buyer_id, 'yard', format('Accepted: %s', v_listing.title),
    format('Meet at %s, %s. Pay or swap in person only.',
           v_place,
           to_char(p_meetup_at at time zone (select u.timezone from public.universities u where u.id = v_listing.university_id),
                   'Dy Mon FMDD, FMHH12:MI AM')),
    jsonb_build_object('route', '/yard/offers/' || v_offer.id));
  perform private.write_audit(v_listing.university_id, 'yard.offer_accepted', 'yard_offers', v_offer.id::text,
    jsonb_build_object('listing_id', v_listing.id));
  return 'accepted';
end;
$function$
;

update public.audit_log
   set metadata = metadata - 'place' - 'meetup_spot_id'
 where action = 'yard.offer_accepted'
   and (metadata ? 'place' or metadata ? 'meetup_spot_id');
