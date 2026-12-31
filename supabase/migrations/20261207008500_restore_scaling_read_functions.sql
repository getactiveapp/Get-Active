-- Restore the original behavior of four functions changed by migration 8300.
-- Each function checks the caller before returning restricted data.
-- Existing search_path and execute permissions remain unchanged.
alter function public.yard_offer(uuid) security definer;
alter function public.yard_listing_offers(uuid) security definer;
alter function public.alumni_hub() security definer;

revoke all on function public.yard_offer(uuid) from public, anon;
revoke all on function public.yard_listing_offers(uuid) from public, anon;
revoke all on function public.alumni_hub() from public, anon;
grant execute on function public.yard_offer(uuid) to authenticated;
grant execute on function public.yard_listing_offers(uuid) to authenticated;
grant execute on function public.alumni_hub() to authenticated;

alter function public.yard_listing_bids(uuid) security definer;
revoke all on function public.yard_listing_bids(uuid) from public, anon;
grant execute on function public.yard_listing_bids(uuid) to authenticated;
