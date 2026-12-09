-- =============================================================================
-- The Yard fix: a top bidder who backs out of a pending auction win ("withdrawn") left the
-- listing "reserved" with no open offer. Like a cancelled win or a declined win, the auction
-- now ends (no second-chance offer). Only public.yard_cancel_offer changes.
-- =============================================================================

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
  -- A winner backing out of a pending auction win also releases the listing (it ends).
  if (v_new = 'cancelled' or v_offer.kind = 'auction_win') and v_listing.status = 'reserved' then
    update public.yard_listings
       set status = case when v_offer.kind = 'auction_win' then 'ended'::public.yard_listing_status else 'active' end,
           closed_at = case when v_offer.kind = 'auction_win' then now() else null end
     where id = v_listing.id;
  end if;
  perform private.notify(case when v_is_seller then v_offer.buyer_id else v_listing.seller_id end, 'yard',
    case when v_new = 'withdrawn' then format('Offer withdrawn: %s', v_listing.title)
         else format('Meetup cancelled: %s', v_listing.title) end,
    case when v_is_seller then 'The seller cancelled the meetup.' else 'The other member cancelled.' end,
    jsonb_build_object('route', case when v_is_seller then '/yard/offers/' || v_offer.id else '/yard/' || v_listing.id end));
  perform private.write_audit(v_listing.university_id, 'yard.offer_' || v_new::text, 'yard_offers', v_offer.id::text,
    jsonb_build_object('listing_id', v_listing.id, 'by_seller', v_is_seller));
  return v_new;
end;
$$;
revoke all on function public.yard_cancel_offer(uuid) from public, anon;
grant execute on function public.yard_cancel_offer(uuid) to authenticated;
