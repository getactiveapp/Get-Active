-- Native maps integration: optional map pin coordinates on events and Yard listings.
-- Keeps existing text-only events and preset Yard meetup spots working seamlessly.

alter table public.events
  add column if not exists location_latitude double precision,
  add column if not exists location_longitude double precision;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'events_location_coords_check'
      and conrelid = 'public.events'::regclass
  ) then
    alter table public.events
      add constraint events_location_coords_check check (
        (location_latitude is null and location_longitude is null)
        or (
          location_latitude is not null
          and location_longitude is not null
          and location_latitude between -90 and 90
          and location_longitude between -180 and 180
        )
      );
  end if;
end $$;

alter table public.yard_listings
  add column if not exists meetup_place text,
  add column if not exists meetup_latitude double precision,
  add column if not exists meetup_longitude double precision;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'yard_listings_meetup_coords_check'
      and conrelid = 'public.yard_listings'::regclass
  ) then
    alter table public.yard_listings
      add constraint yard_listings_meetup_coords_check check (
        (meetup_latitude is null and meetup_longitude is null)
        or (
          meetup_latitude is not null
          and meetup_longitude is not null
          and meetup_latitude between -90 and 90
          and meetup_longitude between -180 and 180
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'yard_listings_meetup_place_len'
      and conrelid = 'public.yard_listings'::regclass
  ) then
    alter table public.yard_listings
      add constraint yard_listings_meetup_place_len check (
        meetup_place is null or char_length(btrim(meetup_place)) <= 120
      );
  end if;
end $$;

-- Expose seller's optional meetup pin on yard_listing() detail payload.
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
      'meetup_place', v_l.meetup_place,
      'meetup_latitude', v_l.meetup_latitude,
      'meetup_longitude', v_l.meetup_longitude,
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

-- Show custom seller meetup place name in yard_browse() when no preset spot is chosen.
create or replace function public.yard_browse(
  p_query text default null,
  p_exchange_type public.yard_exchange_type default null,
  p_kind public.yard_listing_kind default null,
  p_category_id uuid default null,
  p_sort text default 'newest',
  p_limit integer default 30,
  p_offset integer default 0
)
returns table(
  id uuid,
  title text,
  kind public.yard_listing_kind,
  exchange_type public.yard_exchange_type,
  category_id uuid,
  category_name text,
  condition public.yard_item_condition,
  price_cents integer,
  trade_preference text,
  opening_bid_cents integer,
  current_bid_cents integer,
  bid_count integer,
  auction_ends_at timestamp with time zone,
  photo_path text,
  meetup_spot_name text,
  seller_id uuid,
  seller_name text,
  seller_account_type public.account_type,
  published_at timestamp with time zone
)
language plpgsql
stable
security definer
set search_path = ''
as $$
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
         coalesce(s.name, nullif(btrim(l.meetup_place), '')),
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
$$;
