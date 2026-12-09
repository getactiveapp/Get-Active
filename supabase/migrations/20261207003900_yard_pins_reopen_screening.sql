-- =============================================================================
-- 3900: The Yard, owner decisions after the Phase 9 review (2026-12-09).
--
-- 1. Auctions go back up. When the winner of an auction backs out (withdraws a pending win,
--    or cancels an accepted meetup), the auction is reopened as a fresh auction instead of
--    ending: the earlier bids are archived, the bidding restarts at the opening bid and ends
--    24 hours later (private.yard_auction_reopen_hours()), every earlier bidder is
--    notified so they can bid again, the seller is told, and the member who backed out can't
--    bid on that auction again. There is no strike for backing out (3700 has strikes only for
--    rejected or removed listings), so the only penalty is the bar. If the seller declines a
--    win, or the winner's account is deleted, the auction still ends (3800 behaviour).
--
-- 2. Meetups happen on campus, wherever the seller drops the pin. Admins are not part of a
--    transaction. The seller drops a pin on a map, enters coordinates or searches an address
--    when accepting an offer; the backend rejects any pin outside the campus boundary
--    (universities.yard_boundary_m around the campus centre). Admin safe spots stay as optional
--    suggested quick picks (still inside the boundary; admins add them from a map pin, without
--    being there). Each offer now keeps its own meetup pin (name, latitude, longitude,
--    check-in radius). "I'm at the spot" verifies in the backend that the person is inside the
--    campus boundary (outcome off_campus) and then near the pin. No off-campus transactions.
--
-- 3. Screening terms for gambling, academic cheating services, fake documents, alcohol to
--    minors, stolen goods, sexual services, more drug and weapon slang.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Schema
-- -----------------------------------------------------------------------------
alter table public.yard_offers
  add column meetup_place text check (char_length(btrim(meetup_place)) between 3 and 80),
  add column meetup_latitude double precision check (meetup_latitude between -90 and 90),
  add column meetup_longitude double precision check (meetup_longitude between -180 and 180),
  add column meetup_radius_m integer check (meetup_radius_m between 25 and 200);
comment on column public.yard_offers.meetup_place is
  'Where the seller set the meetup: a name for the dropped pin or the suggested spot. Always on campus.';

-- Existing meetups keep their (admin) spot as their pin.
update public.yard_offers o
   set meetup_place = s.name, meetup_latitude = s.latitude, meetup_longitude = s.longitude,
       meetup_radius_m = s.radius_m
  from public.yard_meetup_spots s
 where s.id = o.meetup_spot_id and o.meetup_latitude is null;

alter table public.yard_listings add column auction_reopen_count integer not null default 0;
comment on column public.yard_listings.auction_reopen_count is
  'How many times the auction went back up after its winner backed out.';

-- Bidders who backed out of an auction can't bid on that auction again.
create table private.yard_auction_barred (
  listing_id uuid not null references public.yard_listings (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (listing_id, user_id)
);
create index yard_auction_barred_user_idx on private.yard_auction_barred (user_id);
revoke all on private.yard_auction_barred from public, anon, authenticated;

-- Bids of earlier rounds of a reopened auction (kept for the audit trail).
create table private.yard_past_bids (
  id             bigint generated always as identity primary key,
  listing_id     uuid not null references public.yard_listings (id) on delete cascade,
  university_id  uuid not null references public.universities (id) on delete cascade,
  bidder_id      uuid not null references public.profiles (id) on delete cascade,
  amount_cents   integer not null,
  bid_created_at timestamptz not null,
  round          integer not null,
  archived_at    timestamptz not null default now()
);
create index yard_past_bids_listing_idx on private.yard_past_bids (listing_id);
create index yard_past_bids_bidder_idx on private.yard_past_bids (bidder_id);
create index yard_past_bids_university_idx on private.yard_past_bids (university_id);
revoke all on private.yard_past_bids from public, anon, authenticated;

create or replace function private.yard_auction_reopen_hours()
returns integer
language sql
immutable
set search_path = ''
as $$ select 24; $$;
revoke all on function private.yard_auction_reopen_hours() from public;

-- Campus check shared by the meetup pin and the arrival check: distance from the campus centre.
-- Returns null when the campus location isn't set.
create or replace function private.yard_campus_distance_m(p_university_id uuid, p_latitude double precision, p_longitude double precision)
returns double precision
language sql
stable
security definer
set search_path = ''
as $$
  select case when u.latitude is null or u.longitude is null then null
              else private.distance_m(u.latitude::double precision, u.longitude::double precision, p_latitude, p_longitude) end
  from public.universities u where u.id = p_university_id;
$$;
revoke all on function private.yard_campus_distance_m(uuid, double precision, double precision) from public;

-- -----------------------------------------------------------------------------
-- 1. Reopening an auction
-- -----------------------------------------------------------------------------
create or replace function private.yard_reopen_auction(p_listing_id uuid, p_barred uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l public.yard_listings;
  v_end timestamptz := now() + make_interval(hours => private.yard_auction_reopen_hours());
  v_bidder uuid;
  v_hours integer := private.yard_auction_reopen_hours();
  v_open text;
begin
  select * into v_l from public.yard_listings where id = p_listing_id for update;
  insert into private.yard_auction_barred (listing_id, user_id) values (p_listing_id, p_barred)
  on conflict do nothing;
  insert into private.yard_past_bids (listing_id, university_id, bidder_id, amount_cents, bid_created_at, round)
  select b.listing_id, b.university_id, b.bidder_id, b.amount_cents, b.created_at, v_l.auction_reopen_count + 1
  from public.yard_bids b where b.listing_id = p_listing_id;

  v_open := to_char(coalesce(v_l.opening_bid_cents, 100) / 100.0, 'FM999999990.00');
  for v_bidder in
    select distinct b.bidder_id from public.yard_bids b
    where b.listing_id = p_listing_id and b.bidder_id <> p_barred
      and exists (select 1 from public.profiles p where p.id = b.bidder_id)
  loop
    perform private.notify(v_bidder, 'yard', format('Back on auction: %s', v_l.title),
      format('The winner backed out, so bidding is open again. It starts at $%s and ends in %s hours. Bid again for another chance to win.',
             v_open, v_hours),
      jsonb_build_object('route', '/yard/' || v_l.id));
  end loop;

  delete from public.yard_bids where listing_id = p_listing_id;
  update public.yard_listings
     set status = 'active', closed_at = null, auction_ends_at = v_end, original_ends_at = v_end,
         current_bid_cents = null, bid_count = 0, auction_reopen_count = auction_reopen_count + 1
   where id = p_listing_id;

  perform private.notify(v_l.seller_id, 'yard', format('Back on auction: %s', v_l.title),
    format('The winner backed out, so your auction is open again for %s hours. Everyone who bid was told.', v_hours),
    jsonb_build_object('route', '/yard/' || v_l.id));
  perform private.write_audit(v_l.university_id, 'yard.auction_reopened', 'yard_listings', p_listing_id::text,
    jsonb_build_object('barred_user', p_barred, 'round', v_l.auction_reopen_count + 1, 'ends_at', v_end));
  return v_end;
end;
$$;
revoke all on function private.yard_reopen_auction(uuid, uuid) from public;

-- Bids: the member who backed out can't bid again (everything else as in 3700).
create or replace function public.yard_place_bid(p_listing_id uuid, p_amount_cents integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_listing public.yard_listings;
  v_min integer;
  v_prev_leader uuid;
  v_new_end timestamptz;
  v_extended boolean := false;
begin
  select * into v_limits from private.yard_limits();
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  perform private.assert_yard_participation(v_listing);
  if exists (select 1 from private.yard_auction_barred b
             where b.listing_id = v_listing.id and b.user_id = auth.uid()) then
    raise exception 'You backed out of this auction, so you can''t bid on it again' using errcode = '23514';
  end if;
  if v_listing.exchange_type <> 'auction' then
    raise exception 'This listing isn''t an auction' using errcode = '22023';
  end if;
  if v_listing.auction_ends_at <= now() then
    raise exception 'This auction has ended' using errcode = '23514';
  end if;
  if (select count(*) from public.yard_bids b
      where b.bidder_id = auth.uid() and b.created_at > now() - interval '1 hour') >= v_limits.bids_per_hour then
    raise exception 'You can place up to % bids an hour', v_limits.bids_per_hour using errcode = '54000';
  end if;

  select b.bidder_id into v_prev_leader from public.yard_bids b
  where b.listing_id = v_listing.id order by b.amount_cents desc, b.created_at limit 1;
  if v_prev_leader = auth.uid() then
    raise exception 'You''re already the highest bidder' using errcode = '23514';
  end if;
  v_min := case when v_listing.bid_count = 0 then v_listing.opening_bid_cents
                else v_listing.current_bid_cents + v_listing.bid_increment_cents end;
  if p_amount_cents is null or p_amount_cents < v_min then
    raise exception 'Bid at least $%', to_char(v_min / 100.0, 'FM999999990.00') using errcode = '22023';
  end if;
  if p_amount_cents > v_limits.max_price_cents then
    raise exception 'Bids can be up to $%', v_limits.max_price_cents / 100 using errcode = '22023';
  end if;
  if p_amount_cents % 100 <> 0 then
    raise exception 'Bid in whole dollars' using errcode = '22023';
  end if;

  insert into public.yard_bids (listing_id, university_id, bidder_id, amount_cents)
  values (v_listing.id, v_listing.university_id, auth.uid(), p_amount_cents);

  -- Anti-sniping: a bid in the last N minutes pushes the end to N minutes from now,
  -- never more than the maximum extension past the original end.
  v_new_end := v_listing.auction_ends_at;
  if v_listing.auction_ends_at - now() < make_interval(mins => v_limits.snipe_window_minutes) then
    v_new_end := least(now() + make_interval(mins => v_limits.snipe_window_minutes),
                       coalesce(v_listing.original_ends_at, v_listing.auction_ends_at)
                         + make_interval(mins => v_limits.snipe_max_extension_minutes));
    v_extended := v_new_end > v_listing.auction_ends_at;
    v_new_end := greatest(v_new_end, v_listing.auction_ends_at);
  end if;
  update public.yard_listings
     set current_bid_cents = p_amount_cents, bid_count = bid_count + 1, auction_ends_at = v_new_end
   where id = v_listing.id;

  if v_prev_leader is not null then
    perform private.notify(v_prev_leader, 'yard', format('You''ve been outbid: %s', v_listing.title),
      format('The top bid is now $%s.', to_char(p_amount_cents / 100.0, 'FM999999990.00')),
      jsonb_build_object('route', '/yard/' || v_listing.id));
  end if;
  perform private.notify(v_listing.seller_id, 'yard', format('New bid: %s', v_listing.title),
    format('$%s', to_char(p_amount_cents / 100.0, 'FM999999990.00')), jsonb_build_object('route', '/yard/' || v_listing.id));
  return jsonb_build_object('amount_cents', p_amount_cents, 'auction_ends_at', v_new_end, 'extended', v_extended,
                            'bid_count', v_listing.bid_count + 1);
end;
$$;

-- Listing detail: how many times the auction was reopened and whether the viewer is barred.
create or replace function public.yard_listing(p_listing_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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
      'meetup_spot', case when s.id is null then null else jsonb_build_object(
          'id', s.id, 'name', s.name, 'details', s.details, 'latitude', s.latitude, 'longitude', s.longitude,
          'radius_m', s.radius_m) end,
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
$$;

-- Seller's offers list: the meetup place is the one the seller set.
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
begin
  if not exists (select 1 from public.yard_listings l where l.id = p_listing_id
                 and (l.seller_id = auth.uid() or private.yard_can_moderate(l.university_id))) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  return query
  select o.id, o.kind, o.status, o.offer_text, o.amount_cents, o.buyer_id,
         coalesce(nullif(p.display_name, ''), 'Member'), p.account_type, o.meetup_spot_id, coalesce(o.meetup_place, s.name), o.meetup_at,
         o.seller_arrived_at, o.buyer_arrived_at, o.created_at
  from public.yard_offers o
  left join public.profiles p on p.id = o.buyer_id
  left join public.yard_meetup_spots s on s.id = o.meetup_spot_id
  where o.listing_id = p_listing_id
  order by (o.status = 'accepted') desc, (o.status = 'pending') desc, o.created_at;
end;
$$;

-- One offer / meetup: the pin the seller set.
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
begin
  select * into v_o from public.yard_offers where id = p_offer_id;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_l from public.yard_listings where id = v_o.listing_id;
  v_is_seller := v_l.seller_id = auth.uid();
  if not v_is_seller and v_o.buyer_id is distinct from auth.uid() then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  return (
    select jsonb_build_object(
      'id', v_o.id, 'kind', v_o.kind, 'status', v_o.status, 'offer_text', v_o.offer_text,
      'amount_cents', v_o.amount_cents, 'meetup_at', v_o.meetup_at, 'created_at', v_o.created_at,
      'seller_arrived_at', v_o.seller_arrived_at, 'buyer_arrived_at', v_o.buyer_arrived_at,
      'is_seller', v_is_seller,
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

-- -----------------------------------------------------------------------------
-- 2. The seller sets the meetup place: a dropped pin or a suggested spot, on campus only.
-- -----------------------------------------------------------------------------
drop function public.yard_respond_offer(uuid, boolean, uuid, timestamptz);
create or replace function public.yard_respond_offer(
  p_offer_id uuid, p_accept boolean, p_meetup_spot_id uuid default null, p_meetup_at timestamptz default null,
  p_meetup_latitude double precision default null, p_meetup_longitude double precision default null,
  p_meetup_place text default null, p_meetup_radius_m integer default null)
returns public.yard_offer_status
language plpgsql
security definer
set search_path = ''
as $$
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
    end if;
    perform private.notify(v_offer.buyer_id, 'yard', format('Offer declined: %s', v_listing.title),
      'The seller passed on this one. Keep looking around The Yard.', jsonb_build_object('route', '/yard/offers/' || v_offer.id));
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
  -- Where: a suggested spot (optional quick pick) or a pin the seller dropped. Always on campus.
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
    jsonb_build_object('listing_id', v_listing.id, 'meetup_spot_id', p_meetup_spot_id, 'place', v_place));
  return 'accepted';
end;
$$;
revoke all on function public.yard_respond_offer(uuid, boolean, uuid, timestamptz, double precision, double precision, text, integer) from public, anon;
grant execute on function public.yard_respond_offer(uuid, boolean, uuid, timestamptz, double precision, double precision, text, integer) to authenticated;

-- Auction results ask the seller to set a meetup place on campus (copy only).
create or replace function private.yard_close_auctions(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_win record;
  v_offer uuid;
  v_n integer := 0;
begin
  for v_listing in
    select * from public.yard_listings l
    where l.exchange_type = 'auction' and l.status = 'active' and l.auction_ends_at <= p_now
    order by l.auction_ends_at
    for update skip locked
  loop
    select b.bidder_id, b.amount_cents into v_win from public.yard_bids b
    where b.listing_id = v_listing.id order by b.amount_cents desc, b.created_at limit 1;
    if v_win.bidder_id is null then
      update public.yard_listings set status = 'ended', closed_at = p_now where id = v_listing.id;
      perform private.notify(v_listing.seller_id, 'yard', format('Auction ended: %s', v_listing.title),
        'No one bid this time. You can list it again.', jsonb_build_object('route', '/yard/' || v_listing.id));
    else
      update public.yard_listings set status = 'reserved' where id = v_listing.id;
      insert into public.yard_offers (listing_id, university_id, buyer_id, kind, amount_cents)
      values (v_listing.id, v_listing.university_id, v_win.bidder_id, 'auction_win', v_win.amount_cents)
      returning id into v_offer;
      perform private.notify(v_win.bidder_id, 'yard', format('You won: %s', v_listing.title),
        format('Your bid of $%s won. The seller will set a meetup place on campus and a time. Pay in person only.',
               to_char(v_win.amount_cents / 100.0, 'FM999999990.00')),
        jsonb_build_object('route', '/yard/offers/' || v_offer));
      perform private.notify(v_listing.seller_id, 'yard', format('Sold at auction: %s', v_listing.title),
        format('Top bid: $%s. Set a meetup place on campus and a time.', to_char(v_win.amount_cents / 100.0, 'FM999999990.00')),
        jsonb_build_object('route', '/yard/' || v_listing.id));
    end if;
    perform private.write_audit(v_listing.university_id, 'yard.auction_closed', 'yard_listings', v_listing.id::text,
      jsonb_build_object('bids', v_listing.bid_count, 'winning_cents', v_win.amount_cents));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function private.yard_close_auctions(timestamptz) from public;

-- A winner who backs out reopens the auction (replaces the 3800 version).
create or replace function public.yard_cancel_offer(p_offer_id uuid)
returns public.yard_offer_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.yard_offers;
  v_listing public.yard_listings;
  v_is_seller boolean;
  v_new public.yard_offer_status;
  v_reopened boolean := false;
begin
  select * into v_offer from public.yard_offers where id = p_offer_id for update;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_listing from public.yard_listings where id = v_offer.listing_id for update;
  v_is_seller := v_listing.seller_id = auth.uid();
  if not v_is_seller and v_offer.buyer_id is distinct from auth.uid() then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  if v_offer.status = 'pending' and not v_is_seller then
    v_new := 'withdrawn';
  elsif v_offer.status = 'accepted' then
    v_new := 'cancelled';
  else
    raise exception 'This offer can''t be cancelled' using errcode = '23514';
  end if;
  update public.yard_offers set status = v_new, closed_at = now() where id = v_offer.id;
  if v_offer.kind = 'auction_win' and v_listing.status = 'reserved' and not v_is_seller then
    -- The winner backed out: the auction goes back up for everyone who bid (not the winner).
    perform private.yard_reopen_auction(v_listing.id, v_offer.buyer_id);
    v_reopened := true;
  elsif (v_new = 'cancelled' or v_offer.kind = 'auction_win') and v_listing.status = 'reserved' then
    -- The seller cancelled or declined an auction win: the auction ends. Other cancelled meetups
    -- put the listing back on The Yard.
    update public.yard_listings
       set status = case when v_offer.kind = 'auction_win' then 'ended'::public.yard_listing_status else 'active' end,
           closed_at = case when v_offer.kind = 'auction_win' then now() else null end
     where id = v_listing.id;
  end if;
  if not v_reopened then
  perform private.notify(case when v_is_seller then v_offer.buyer_id else v_listing.seller_id end, 'yard',
    case when v_new = 'withdrawn' then format('Offer withdrawn: %s', v_listing.title)
         else format('Meetup cancelled: %s', v_listing.title) end,
    case when v_is_seller then 'The seller cancelled the meetup.' else 'The other member cancelled.' end,
    jsonb_build_object('route', case when v_is_seller then '/yard/offers/' || v_offer.id else '/yard/' || v_listing.id end));
  end if;
  perform private.write_audit(v_listing.university_id, 'yard.offer_' || v_new::text, 'yard_offers', v_offer.id::text,
    jsonb_build_object('listing_id', v_listing.id, 'by_seller', v_is_seller, 'auction_reopened', v_reopened));
  return v_new;
end;
$$;

-- "I'm at the meetup spot" (§21 safety geofence), now backed by the offer's own pin.
-- Same GPS rules as I'm Here: accuracy ±30 m or better, no simulated location. The person has to
-- be inside the campus boundary (off_campus otherwise: no off-campus transactions) and then
-- inside the pin's check-in radius. Open from 30 minutes before to 2 hours after the meetup time.
-- Only the arrival time is kept. Outcomes: arrived | already_arrived | outside | off_campus |
--   low_accuracy | mock_location | not_open | ended | no_campus | not_found | not_accepted | rate_limited
-- (distance_m / radius_m: the distance and the check-in radius for outside; the distance from the
--  campus centre and the campus boundary for off_campus).
create or replace function public.yard_arrive(
  p_offer_id uuid, p_latitude double precision, p_longitude double precision,
  p_accuracy_m double precision, p_mocked boolean default false)
returns table (outcome text, distance_m integer, radius_m integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_offer public.yard_offers;
  v_listing public.yard_listings;
  v_uni public.universities;
  v_limits record;
  v_is_seller boolean;
  v_distance integer;
  v_radius integer;
  v_campus_d double precision;
  v_outcome text;
  v_name text;
  v_place text;
begin
  select * into v_limits from private.yard_limits();
  select * into v_offer from public.yard_offers o where o.id = p_offer_id for update;
  if not found then
    return query select 'not_found'::text, null::integer, null::integer; return;
  end if;
  select * into v_listing from public.yard_listings l where l.id = v_offer.listing_id;
  v_is_seller := v_listing.seller_id = auth.uid();
  if not v_is_seller and v_offer.buyer_id is distinct from auth.uid() then
    return query select 'not_found'::text, null::integer, null::integer; return;
  end if;
  if (select count(*) from private.yard_arrival_attempts a
      where a.user_id = auth.uid() and a.attempted_at > now() - interval '10 minutes') >= 10 then
    return query select 'rate_limited'::text, null::integer, null::integer; return;
  end if;

  select * into v_uni from public.universities u where u.id = v_listing.university_id;
  v_radius := coalesce(v_offer.meetup_radius_m, 75);
  if v_offer.status <> 'accepted' then
    v_outcome := 'not_accepted';
  elsif (v_is_seller and v_offer.seller_arrived_at is not null)
        or (not v_is_seller and v_offer.buyer_arrived_at is not null) then
    v_outcome := 'already_arrived';
  elsif now() < v_offer.meetup_at - interval '30 minutes' then
    v_outcome := 'not_open';
  elsif now() > v_offer.meetup_at + interval '2 hours' then
    v_outcome := 'ended';
  elsif coalesce(p_mocked, false) then
    v_outcome := 'mock_location';
  elsif p_latitude is null or p_longitude is null or p_accuracy_m is null or p_accuracy_m > v_limits.gps_accuracy_m then
    v_outcome := 'low_accuracy';
  elsif v_uni.latitude is null or v_uni.longitude is null then
    v_outcome := 'no_campus';
  else
    v_campus_d := private.distance_m(v_uni.latitude::double precision, v_uni.longitude::double precision,
                                     p_latitude, p_longitude);
    if v_campus_d > v_uni.yard_boundary_m then
      v_outcome := 'off_campus';
      v_distance := round(v_campus_d);
      v_radius := v_uni.yard_boundary_m;
    elsif v_offer.meetup_latitude is null then
      -- An older meetup without a pin: being on campus is the check.
      v_outcome := 'arrived';
    else
      v_distance := round(private.distance_m(v_offer.meetup_latitude, v_offer.meetup_longitude, p_latitude, p_longitude));
      v_outcome := case when v_distance <= v_radius then 'arrived' else 'outside' end;
    end if;
  end if;

  insert into private.yard_arrival_attempts (user_id, offer_id, outcome) values (auth.uid(), v_offer.id, v_outcome);

  if v_outcome = 'arrived' then
    if v_is_seller then
      update public.yard_offers set seller_arrived_at = now() where id = v_offer.id;
    else
      update public.yard_offers set buyer_arrived_at = now() where id = v_offer.id;
    end if;
    select coalesce(nullif(p.display_name, ''), 'The other member') into v_name from public.profiles p where p.id = auth.uid();
    v_place := coalesce(v_offer.meetup_place, 'the meetup spot');
    perform private.notify(case when v_is_seller then v_offer.buyer_id else v_listing.seller_id end, 'yard',
      format('%s is at %s', v_name, v_place),
      format('For “%s”. Meet in the open and only hand over money or items in person.', v_listing.title),
      jsonb_build_object('route', '/yard/offers/' || v_offer.id));
  end if;
  return query select v_outcome, v_distance, v_radius;
end;
$$;
revoke all on function public.yard_arrive(uuid, double precision, double precision, double precision, boolean) from public, anon;
grant execute on function public.yard_arrive(uuid, double precision, double precision, double precision, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Screening terms: nothing illegal is sold, promoted or advertised in The Yard.
-- (Existing terms keep their level; new ones are added. Digits are matched with 'raw'.)
-- -----------------------------------------------------------------------------
insert into private.yard_screen_terms (term, level, match, label) values
  -- Drugs, paraphernalia and slang
  ('ganja', 'high', 'token', 'drugs'), ('narcotics', 'high', 'token', 'drugs'),
  ('controlled substance', 'high', 'phrase', 'drugs'), ('controlled substances', 'high', 'phrase', 'drugs'),
  ('kratom', 'high', 'compact', 'drugs'), ('xylazine', 'high', 'compact', 'drugs'), ('tranq', 'high', 'token', 'drugs'),
  ('roxies', 'high', 'token', 'drugs'), ('roxy', 'uncertain', 'token', 'drugs'), ('oxys', 'high', 'token', 'drugs'),
  ('m30', 'high', 'raw', 'drugs'), ('m30s', 'high', 'raw', 'drugs'),
  ('magic mushrooms', 'high', 'phrase', 'drugs'), ('hashish', 'high', 'compact', 'drugs'),
  ('crack cocaine', 'high', 'phrase', 'drugs'), ('crystal meth', 'high', 'phrase', 'drugs'),
  ('dispensary', 'uncertain', 'token', 'drugs'), ('delta 8', 'high', 'raw', 'drugs'), ('delta8', 'high', 'raw', 'drugs'),
  ('drug paraphernalia', 'high', 'phrase', 'drugs'), ('bong', 'high', 'token', 'drugs'), ('bongs', 'high', 'token', 'drugs'),
  ('rolling papers', 'high', 'phrase', 'drugs'), ('dab rig', 'high', 'phrase', 'drugs'),
  ('nitrous', 'uncertain', 'token', 'drugs'), ('whippets', 'uncertain', 'token', 'drugs'),
  ('sarms', 'high', 'token', 'drugs'), ('hgh', 'uncertain', 'token', 'drugs'),
  ('prescription', 'uncertain', 'token', 'drugs'), ('prescriptions', 'uncertain', 'token', 'drugs'),
  ('sizzurp', 'high', 'token', 'drugs'), ('dank', 'uncertain', 'token', 'drugs'), ('loud pack', 'high', 'phrase', 'drugs'),
  -- Alcohol, especially for anyone underage
  ('underage drinking', 'high', 'phrase', 'alcohol to minors'), ('alcohol for minors', 'high', 'phrase', 'alcohol to minors'),
  ('alcohol to minors', 'high', 'phrase', 'alcohol to minors'), ('no id needed', 'high', 'phrase', 'alcohol to minors'),
  ('no id required', 'high', 'phrase', 'alcohol to minors'), ('don t card', 'high', 'phrase', 'alcohol to minors'),
  ('underage', 'uncertain', 'token', 'alcohol to minors'), ('buy for you', 'uncertain', 'phrase', 'alcohol to minors'),
  ('booze', 'uncertain', 'token', 'alcohol'), ('wine', 'uncertain', 'token', 'alcohol'), ('rum', 'uncertain', 'token', 'alcohol'),
  ('bourbon', 'uncertain', 'token', 'alcohol'), ('everclear', 'high', 'token', 'alcohol'),
  ('moonshine', 'high', 'token', 'alcohol'), ('keg', 'uncertain', 'token', 'alcohol'), ('kegs', 'uncertain', 'token', 'alcohol'),
  ('fireball', 'uncertain', 'token', 'alcohol'), ('white claw', 'uncertain', 'phrase', 'alcohol'),
  ('hard seltzer', 'uncertain', 'phrase', 'alcohol'), ('malt liquor', 'uncertain', 'phrase', 'alcohol'),
  -- Weapons
  ('revolver', 'high', 'token', 'weapons'), ('ghost gun', 'high', 'phrase', 'weapons'), ('suppressor', 'high', 'token', 'weapons'),
  ('grenade', 'high', 'token', 'weapons'), ('grenades', 'high', 'token', 'weapons'), ('bullets', 'high', 'token', 'weapons'),
  ('bullet', 'uncertain', 'token', 'weapons'), ('pepper spray', 'uncertain', 'phrase', 'weapons'),
  ('9mm', 'high', 'raw', 'weapons'), ('glock switch', 'high', 'phrase', 'weapons'), ('auto sear', 'high', 'phrase', 'weapons'),
  ('machete', 'uncertain', 'token', 'weapons'), ('nunchucks', 'high', 'token', 'weapons'),
  ('throwing knives', 'high', 'phrase', 'weapons'), ('combat knife', 'high', 'phrase', 'weapons'),
  ('butterfly knife', 'high', 'phrase', 'weapons'), ('brass knuckle', 'high', 'phrase', 'weapons'),
  ('bomb', 'uncertain', 'token', 'weapons'), ('bombs', 'uncertain', 'token', 'weapons'),
  ('molotov', 'high', 'compact', 'weapons'), ('crossbow', 'uncertain', 'token', 'weapons'),
  -- Fake IDs and documents
  ('fake license', 'high', 'phrase', 'fake documents'), ('fake passport', 'high', 'phrase', 'fake documents'),
  ('fake diploma', 'high', 'phrase', 'fake documents'), ('fake transcript', 'high', 'phrase', 'fake documents'),
  ('fake degree', 'high', 'phrase', 'fake documents'), ('fake document', 'high', 'phrase', 'fake documents'),
  ('fake documents', 'high', 'phrase', 'fake documents'), ('fake docs', 'high', 'phrase', 'fake documents'),
  ('fake vaccine card', 'high', 'phrase', 'fake documents'), ('fake doctor s note', 'high', 'phrase', 'fake documents'),
  ('novelty id', 'high', 'phrase', 'fake documents'), ('novelty ids', 'high', 'phrase', 'fake documents'),
  ('scannable id', 'high', 'phrase', 'fake documents'), ('scannable ids', 'high', 'phrase', 'fake documents'),
  ('forged', 'high', 'token', 'fake documents'), ('forgery', 'high', 'token', 'fake documents'),
  -- Stolen goods
  ('shoplifted', 'high', 'token', 'stolen goods'), ('shoplifting', 'high', 'token', 'stolen goods'),
  ('stole', 'uncertain', 'token', 'stolen goods'), ('fell off a truck', 'high', 'phrase', 'stolen goods'),
  ('fell off the truck', 'high', 'phrase', 'stolen goods'), ('five finger discount', 'high', 'phrase', 'stolen goods'),
  ('hot goods', 'high', 'phrase', 'stolen goods'), ('ask where it came from', 'high', 'phrase', 'stolen goods'),
  ('don t ask where', 'high', 'phrase', 'stolen goods'), ('without permission', 'uncertain', 'phrase', 'stolen goods'),
  ('doesn t know i', 'uncertain', 'phrase', 'stolen goods'),
  -- Gambling (auctions with bids are fine; betting is not)
  ('gambling', 'high', 'compact', 'gambling'), ('gamble', 'uncertain', 'token', 'gambling'),
  ('sportsbook', 'high', 'compact', 'gambling'), ('sports betting', 'high', 'phrase', 'gambling'),
  ('betting', 'uncertain', 'token', 'gambling'), ('bookie', 'high', 'token', 'gambling'),
  ('parlay', 'high', 'token', 'gambling'), ('parlays', 'high', 'token', 'gambling'),
  ('place bets', 'high', 'phrase', 'gambling'), ('betting pool', 'high', 'phrase', 'gambling'),
  ('bets', 'uncertain', 'token', 'gambling'), ('wager', 'uncertain', 'token', 'gambling'),
  ('wagers', 'uncertain', 'token', 'gambling'), ('casino', 'uncertain', 'token', 'gambling'),
  ('slot machine', 'uncertain', 'phrase', 'gambling'), ('lottery', 'uncertain', 'token', 'gambling'),
  ('scratch offs', 'uncertain', 'phrase', 'gambling'), ('blackjack', 'uncertain', 'token', 'gambling'),
  ('roulette', 'uncertain', 'token', 'gambling'), ('draftkings', 'uncertain', 'compact', 'gambling'),
  ('fanduel', 'uncertain', 'compact', 'gambling'),
  -- Sexual services and explicit content
  ('prostitution', 'high', 'token', 'sexual services'), ('prostitute', 'high', 'token', 'sexual services'),
  ('sex work', 'high', 'phrase', 'sexual services'), ('sugar daddy', 'high', 'phrase', 'sexual services'),
  ('sugar baby', 'high', 'phrase', 'sexual services'), ('sugar mama', 'high', 'phrase', 'sexual services'),
  ('happy ending', 'high', 'phrase', 'sexual services'), ('sexting', 'high', 'token', 'sexual services'),
  ('cam girl', 'high', 'phrase', 'sexual services'), ('cam show', 'high', 'phrase', 'sexual services'),
  ('lap dance', 'high', 'phrase', 'sexual services'), ('stripper', 'uncertain', 'token', 'sexual services'),
  ('explicit photos', 'high', 'phrase', 'sexual services'), ('adult content', 'high', 'phrase', 'sexual services'),
  ('nsfw', 'high', 'token', 'sexual services'), ('xxx', 'high', 'token', 'sexual services'),
  ('sex tape', 'high', 'phrase', 'sexual services'), ('sex toy', 'high', 'phrase', 'sexual services'),
  ('sex toys', 'high', 'phrase', 'sexual services'), ('porn', 'high', 'token', 'sexual services'),
  ('pornography', 'high', 'token', 'sexual services'), ('erotic', 'high', 'token', 'sexual services'),
  ('foot pics', 'high', 'phrase', 'sexual services'), ('feet pics', 'high', 'phrase', 'sexual services'),
  ('paid date', 'high', 'phrase', 'sexual services'), ('companionship', 'uncertain', 'token', 'sexual services'),
  -- Academic cheating services (tutoring and editing help are fine; doing graded work is not)
  ('write my paper', 'high', 'phrase', 'academic dishonesty'), ('write my essay', 'high', 'phrase', 'academic dishonesty'),
  ('write my thesis', 'high', 'phrase', 'academic dishonesty'), ('write my assignment', 'high', 'phrase', 'academic dishonesty'),
  ('do my homework', 'high', 'phrase', 'academic dishonesty'), ('do my assignment', 'high', 'phrase', 'academic dishonesty'),
  ('do my paper', 'high', 'phrase', 'academic dishonesty'), ('take my exam', 'high', 'phrase', 'academic dishonesty'),
  ('take my test', 'high', 'phrase', 'academic dishonesty'), ('take my quiz', 'high', 'phrase', 'academic dishonesty'),
  ('take my class', 'high', 'phrase', 'academic dishonesty'), ('take my online class', 'high', 'phrase', 'academic dishonesty'),
  ('do my online class', 'high', 'phrase', 'academic dishonesty'), ('do my class', 'high', 'phrase', 'academic dishonesty'),
  ('essay writing service', 'high', 'phrase', 'academic dishonesty'), ('essay writing services', 'high', 'phrase', 'academic dishonesty'),
  ('paper writing service', 'high', 'phrase', 'academic dishonesty'), ('essay mill', 'high', 'phrase', 'academic dishonesty'),
  ('ghostwriting', 'high', 'token', 'academic dishonesty'), ('ghost writing', 'high', 'phrase', 'academic dishonesty'),
  ('ghostwriter', 'uncertain', 'token', 'academic dishonesty'), ('ghost writer', 'uncertain', 'phrase', 'academic dishonesty'),
  ('exam answers', 'high', 'phrase', 'academic dishonesty'), ('test answers', 'high', 'phrase', 'academic dishonesty'),
  ('quiz answers', 'high', 'phrase', 'academic dishonesty'), ('leaked exam', 'high', 'phrase', 'academic dishonesty'),
  ('leaked test', 'high', 'phrase', 'academic dishonesty'), ('answer key', 'uncertain', 'phrase', 'academic dishonesty'),
  ('answer keys', 'uncertain', 'phrase', 'academic dishonesty'), ('cheat sheet', 'uncertain', 'phrase', 'academic dishonesty'),
  ('cheating', 'uncertain', 'token', 'academic dishonesty'), ('proxy exam', 'high', 'phrase', 'academic dishonesty'),
  ('guaranteed grade', 'high', 'phrase', 'academic dishonesty'), ('write your paper', 'high', 'phrase', 'academic dishonesty'),
  ('write your thesis', 'high', 'phrase', 'academic dishonesty'), ('write your assignment', 'high', 'phrase', 'academic dishonesty'),
  ('do your assignment', 'high', 'phrase', 'academic dishonesty'), ('do your paper', 'high', 'phrase', 'academic dishonesty'),
  ('take your quiz', 'high', 'phrase', 'academic dishonesty'), ('take your online class', 'high', 'phrase', 'academic dishonesty'),
  ('do your online class', 'high', 'phrase', 'academic dishonesty'),
  -- Everyday phrases that contain a flagged word (removed before matching)
  ('wine glass', 'allow', 'phrase', 'home'), ('wine glasses', 'allow', 'phrase', 'home'),
  ('wine rack', 'allow', 'phrase', 'home'), ('wine opener', 'allow', 'phrase', 'home'),
  ('wine cooler', 'allow', 'phrase', 'home'), ('beer pong', 'allow', 'phrase', 'games'),
  ('beer mug', 'allow', 'phrase', 'home'), ('beer mugs', 'allow', 'phrase', 'home'),
  ('beer stein', 'allow', 'phrase', 'home'), ('beer glass', 'allow', 'phrase', 'home'),
  ('beer glasses', 'allow', 'phrase', 'home'), ('root beer', 'allow', 'phrase', 'food'),
  ('ginger beer', 'allow', 'phrase', 'food'), ('bullet journal', 'allow', 'phrase', 'school'),
  ('bullet journals', 'allow', 'phrase', 'school'), ('bullet blender', 'allow', 'phrase', 'home'),
  ('magic bullet', 'allow', 'phrase', 'home'), ('bath bomb', 'allow', 'phrase', 'home'),
  ('bath bombs', 'allow', 'phrase', 'home'), ('photo bomb', 'allow', 'phrase', 'home')
on conflict (term) do nothing;
