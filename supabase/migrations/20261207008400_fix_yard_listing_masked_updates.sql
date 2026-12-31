-- Preserve hidden Yard fields when sellers edit listings through the masked view.
CREATE OR REPLACE FUNCTION private.guard_yard_listing_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_limits record;
  v_cat public.yard_categories;
  v_path text;
  v_content_changed boolean;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  select * into v_limits from private.yard_limits();

  new.title := btrim(new.title);
  new.description := btrim(new.description);
  new.trade_preference := nullif(btrim(coalesce(new.trade_preference, '')), '');
  new.service_terms := nullif(btrim(coalesce(new.service_terms, '')), '');

  if tg_op = 'INSERT' then
    if private.yard_is_restricted(auth.uid(), new.university_id) then
      raise exception 'Your Yard access is paused, so you can''t create listings right now' using errcode = '42501';
    end if;
    if (select count(*) from public.yard_listings l
        where l.seller_id = auth.uid() and l.created_at > now() - interval '1 day') >= v_limits.listings_per_day then
      raise exception 'You can create up to % listings a day', v_limits.listings_per_day using errcode = '54000';
    end if;
    new.seller_id := auth.uid();
    new.seller_kind := case when private.is_school_host(auth.uid(), new.university_id) then 'school' else 'member' end;
    new.status := 'draft';
    new.screening := '{}'::jsonb;
    new.rejection_reason := null;
    new.appeal_note := null;
    new.appealed_at := null;
    new.under_review_at := null;
    new.moderation_note := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.submitted_at := null;
    new.published_at := null;
    new.closed_at := null;
    new.current_bid_cents := null;
    new.bid_count := 0;
    new.original_ends_at := null;
    new.photo_paths := '{}';   -- photos are added after upload (they live in the listing's folder)
    new.created_at := now();
  else
    -- The public view hides moderation and private meetup fields from some readers.
    -- Keep their stored values when the reader updates another field.
    if not (coalesce(private.yard_can_moderate(old.university_id), false)
            or coalesce(private.is_app_owner(), false)) then
      if new.screening is null then new.screening := old.screening; end if;
      if new.moderation_note is null then new.moderation_note := old.moderation_note; end if;
      if new.reviewed_by is null then new.reviewed_by := old.reviewed_by; end if;
      if new.reviewed_at is null then new.reviewed_at := old.reviewed_at; end if;
      if old.seller_id is distinct from auth.uid() then
        if new.rejection_reason is null then new.rejection_reason := old.rejection_reason; end if;
        if new.appeal_note is null then new.appeal_note := old.appeal_note; end if;
        if new.appealed_at is null then new.appealed_at := old.appealed_at; end if;
        if new.under_review_at is null then new.under_review_at := old.under_review_at; end if;
      end if;
    end if;
    if new.meetup_spot_id is null
       and not coalesce(private.yard_can_see_general_spot(old.id, old.seller_id, old.status), false) then
      new.meetup_spot_id := old.meetup_spot_id;
    end if;
    if not coalesce(private.yard_can_see_specific_meetup(old.id, old.seller_id), false) then
      if new.meetup_place is null then new.meetup_place := old.meetup_place; end if;
      if new.meetup_latitude is null then new.meetup_latitude := old.meetup_latitude; end if;
      if new.meetup_longitude is null then new.meetup_longitude := old.meetup_longitude; end if;
    end if;

    if new.seller_id is distinct from old.seller_id or new.university_id is distinct from old.university_id
       or new.seller_kind is distinct from old.seller_kind or new.status is distinct from old.status
       or new.screening is distinct from old.screening or new.rejection_reason is distinct from old.rejection_reason
       or new.appeal_note is distinct from old.appeal_note or new.appealed_at is distinct from old.appealed_at
       or new.under_review_at is distinct from old.under_review_at
       or new.moderation_note is distinct from old.moderation_note or new.reviewed_by is distinct from old.reviewed_by
       or new.reviewed_at is distinct from old.reviewed_at or new.submitted_at is distinct from old.submitted_at
       or new.published_at is distinct from old.published_at or new.closed_at is distinct from old.closed_at
       or new.current_bid_cents is distinct from old.current_bid_cents or new.bid_count is distinct from old.bid_count
       or new.original_ends_at is distinct from old.original_ends_at or new.created_at is distinct from old.created_at then
      raise exception 'That listing field can''t be changed' using errcode = '42501';
    end if;
    v_content_changed :=
      new.kind is distinct from old.kind or new.category_id is distinct from old.category_id
      or new.exchange_type is distinct from old.exchange_type or new.title is distinct from old.title
      or new.description is distinct from old.description or new.condition is distinct from old.condition
      or new.price_cents is distinct from old.price_cents or new.trade_preference is distinct from old.trade_preference
      or new.service_terms is distinct from old.service_terms
      or new.opening_bid_cents is distinct from old.opening_bid_cents
      or new.bid_increment_cents is distinct from old.bid_increment_cents
      or new.auction_ends_at is distinct from old.auction_ends_at
      or new.photo_paths is distinct from old.photo_paths;
    if old.status in ('reserved', 'completed', 'ended', 'withdrawn', 'removed') then
      raise exception 'This listing can''t be edited any more' using errcode = '23514';
    end if;
    if v_content_changed and old.bid_count > 0 then
      raise exception 'An auction with bids can''t be changed' using errcode = '23514';
    end if;
    if v_content_changed and old.status <> 'draft' then
      if exists (select 1 from public.yard_offers o
                 where o.listing_id = old.id and o.status in ('pending', 'accepted')) then
        raise exception 'Decline or finish the open offers before changing this listing' using errcode = '23514';
      end if;
      -- Back to draft: it has to be submitted and screened again.
      new.status := 'draft';
      new.published_at := null;
      new.rejection_reason := null;
      new.screening := '{}'::jsonb;
    end if;
  end if;

  if new.university_id is distinct from private.current_university_id() then
    raise exception 'Listings belong to your own university' using errcode = '42501';
  end if;
  select * into v_cat from public.yard_categories c where c.id = new.category_id;
  if not found or not v_cat.is_active
     or (v_cat.university_id is not null and v_cat.university_id <> new.university_id) then
    raise exception 'Choose one of The Yard''s categories' using errcode = '23514';
  end if;
  if v_cat.kind <> new.kind then
    raise exception 'That category is for %s', case when v_cat.kind = 'item' then 'item' else 'service' end
      using errcode = '23514';
  end if;
  if new.meetup_spot_id is not null and not exists (
       select 1 from public.yard_meetup_spots s
       where s.id = new.meetup_spot_id and s.university_id = new.university_id and s.is_active) then
    raise exception 'Choose one of your campus''s safe meetup spots' using errcode = '23514';
  end if;
  foreach v_path in array new.photo_paths loop
    if v_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
      raise exception 'Listing photos must be uploaded to the listing''s own folder' using errcode = '23514';
    end if;
  end loop;
  if cardinality(new.photo_paths) <> (select count(distinct p) from unnest(new.photo_paths) p) then
    raise exception 'Each photo can only be added once' using errcode = '23514';
  end if;
  return new;
end;
$function$;
