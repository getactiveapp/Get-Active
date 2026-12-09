-- Phase 9 follow-up: the seller's offer notification no longer says "safe meetup spot".
-- Admins are not part of a transaction; the seller drops a meetup pin on campus (migration 3900).
-- Only the notification wording changes; behaviour is identical to migration 3700.
create or replace function public.yard_make_offer(p_listing_id uuid, p_offer_text text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_listing public.yard_listings;
  v_kind public.yard_offer_kind;
  v_text text := nullif(btrim(coalesce(p_offer_text, '')), '');
  v_id uuid;
  v_buyer_name text;
begin
  select * into v_limits from private.yard_limits();
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  perform private.assert_yard_participation(v_listing);
  v_kind := case v_listing.exchange_type
              when 'sell' then 'request'::public.yard_offer_kind
              when 'free' then 'claim'
              when 'auction' then null
              else 'trade' end;
  if v_kind is null then
    raise exception 'Place a bid on an auction' using errcode = '22023';
  end if;
  if v_kind = 'trade' then
    if v_text is null or char_length(v_text) not between 3 and 280 then
      raise exception 'Say what you''re offering in exchange (3–280 characters)' using errcode = '22023';
    end if;
    if private.yard_screen(v_text) ->> 'risk' = 'high' then
      raise exception 'That offer includes something The Yard doesn''t allow' using errcode = '22023';
    end if;
  elsif v_text is not null then
    -- No direct messaging (§17): only trade offers carry text.
    raise exception 'Only trade offers include a description' using errcode = '22023';
  end if;
  if exists (select 1 from public.yard_offers o
             where o.listing_id = v_listing.id and o.buyer_id = auth.uid() and o.status in ('pending', 'accepted')) then
    raise exception 'You already have an open offer on this listing' using errcode = '23505';
  end if;
  if (select count(*) from public.yard_offers o
      where o.buyer_id = auth.uid() and o.created_at > now() - interval '1 day') >= v_limits.offers_per_day then
    raise exception 'You can send up to % offers a day', v_limits.offers_per_day using errcode = '54000';
  end if;

  insert into public.yard_offers (listing_id, university_id, buyer_id, kind, offer_text, amount_cents)
  values (v_listing.id, v_listing.university_id, auth.uid(), v_kind, v_text,
          case when v_kind = 'request' then v_listing.price_cents when v_kind = 'claim' then 0 end)
  returning id into v_id;

  select coalesce(nullif(p.display_name, ''), 'A member') into v_buyer_name from public.profiles p where p.id = auth.uid();
  perform private.notify(v_listing.seller_id, 'yard',
    case v_kind when 'request' then format('%s wants “%s”', v_buyer_name, v_listing.title)
                when 'claim' then format('%s asked for “%s”', v_buyer_name, v_listing.title)
                else format('Trade offer for “%s”', v_listing.title) end,
    case when v_kind = 'trade' then format('%s offers: %s', v_buyer_name, v_text)
         else 'Accept it and drop a meetup pin on campus with a time.' end,
    jsonb_build_object('route', '/yard/' || v_listing.id));
  return v_id;
end;
$$;
revoke all on function public.yard_make_offer(uuid, text) from public, anon;
grant execute on function public.yard_make_offer(uuid, text) to authenticated;
