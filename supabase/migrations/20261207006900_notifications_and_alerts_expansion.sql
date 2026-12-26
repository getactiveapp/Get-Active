-- 6900: App-wide notifications and alerts expansion.
--
--   * Lock-screen push text for The Yard: show real title/body for yard alerts while keeping
--     account and attendance private on the lock screen.
--   * Push payload badge count: send the member's live unread count with every Expo push.
--   * The Yard / Auctions:
--       - 1-hour and 15-minute ending-soon reminders for seller, leader, and active bidders.
--       - Auction-closed notifications for losing bidders.
--       - Anti-snipe time-extension notifications for seller and bidders.
--       - 1-hour meetup reminders for seller and buyer.
--       - Auto-approved listing live notification for seller.
--       - Accurate wording when a seller declines/cancels an auction win.
--       - Moderator/admin/owner alerts when a Yard listing is held, appealed, reported, or auto-hidden.
--   * Admin & Owner review queues:
--       - Pending account verification, Active Member applications, organization contact review,
--         held posts, content reports, and auto-hidden posts/events.
--   * Events & Organizations:
--       - Notify registrants when a published upcoming event is deleted.
--       - Notify a member when removed as an organization officer.
--       - Notify university admins and app owners when a new organization is created.

-- -----------------------------------------------------------------------------
-- 1. Lock-screen push body & badge count
-- -----------------------------------------------------------------------------
create or replace function private.push_body(p_category public.notification_category, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_category in ('account', 'attendance') then 'Open Get Active for the details.'
    else left(coalesce(nullif(btrim(p_body), ''), 'Open Get Active for the details.'), 178)
  end;
$$;
revoke all on function private.push_body(public.notification_category, text) from public;

create or replace function private.push_send_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch bigint[];
  v_messages jsonb;
  v_request bigint;
  v_sent integer := 0;
begin
  -- Not worth sending any more.
  update private.push_outbox o
     set status = 'skipped', error = 'token_removed', finished_at = now()
   where o.status = 'pending' and o.token_id is null;
  update private.push_outbox o
     set status = 'skipped', finished_at = now(),
         error = case
           when t.disabled_at is not null then 'token_disabled'
           when n.read_at is not null then 'read_in_app'
           when o.created_at < now() - interval '24 hours' then 'expired'
           else 'push_turned_off' end
    from public.push_tokens t, public.notifications n
   where o.status = 'pending' and o.not_before <= now()
     and t.id = o.token_id and n.id = o.notification_id
     and (t.disabled_at is not null or t.user_id <> o.user_id or n.read_at is not null
          or o.created_at < now() - interval '24 hours'
          or not private.push_wanted(o.user_id, o.category));

  for i in 1..10 loop
    with due as (
      select o.id from private.push_outbox o
      where o.status = 'pending' and o.not_before <= now()
      order by o.not_before, o.id
      limit 100
      for update skip locked
    ), numbered as (
      select d.id, (row_number() over (order by d.id) - 1)::integer as pos from due d
    ), marked as (
      update private.push_outbox o
         set status = 'sending', batch_position = nb.pos, attempts = o.attempts + 1,
             sent_at = now(), error = null
        from numbered nb
       where o.id = nb.id
      returning o.id, nb.pos
    )
    select array_agg(m.id order by m.pos),
           jsonb_agg(jsonb_build_object(
             'to', t.token,
             'title', n.title,
             'body', private.push_body(n.category, n.body),
             'data', jsonb_strip_nulls(jsonb_build_object(
                       'route', n.data ->> 'route', 'notification_id', n.id)),
             'sound', 'default',
             'channelId', 'default',
             'badge', (select count(*)::integer
                       from public.notifications un
                       where un.user_id = o.user_id and un.read_at is null),
             'ttl', case when n.category in ('event_reminders', 'attendance') then 3600 else 86400 end
           ) order by m.pos)
      into v_batch, v_messages
      from marked m
      join private.push_outbox o on o.id = m.id
      join public.push_tokens t on t.id = o.token_id
      join public.notifications n on n.id = o.notification_id;
    exit when v_batch is null;
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      into v_request
      using 'https://exp.host/--/api/v2/push/send', v_messages, private.expo_push_headers();
    update private.push_outbox o set request_id = v_request where o.id = any (v_batch);
    v_sent := v_sent + array_length(v_batch, 1);
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.push_send_due() from public;

-- -----------------------------------------------------------------------------
-- 2. Reviewer fan-out helper (university admins + active app owners + delegated grants)
-- -----------------------------------------------------------------------------
create or replace function private.notify_university_reviewers(
  p_university_id uuid,
  p_permission text,
  p_category public.notification_category,
  p_title text,
  p_body text default '',
  p_data jsonb default '{}'::jsonb,
  p_exclude_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_count integer := 0;
begin
  if p_university_id is null then
    return 0;
  end if;

  for v_uid in
    select distinct recipients.user_id
    from (
      select ua.user_id
      from public.university_admins ua
      join public.profiles p on p.id = ua.user_id
      where ua.university_id = p_university_id
        and ua.revoked_at is null
        and p.verification_status = 'verified'
      union
      select ao.user_id
      from public.app_owners ao
      join public.profiles p on p.id = ao.user_id
      where ao.revoked_at is null
        and p.verification_status = 'verified'
      union
      select g.user_id
      from public.user_permission_grants g
      join public.profiles p on p.id = g.user_id
      where p_permission is not null
        and g.university_id = p_university_id
        and g.permission = p_permission
        and g.revoked_at is null
        and (g.expires_at is null or g.expires_at > now())
        and p.university_id = p_university_id
        and p.verification_status = 'verified'
    ) recipients
    where p_exclude_user_id is null or recipients.user_id <> p_exclude_user_id
  loop
    perform private.notify(v_uid, p_category, p_title, p_body, p_data);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function private.notify_university_reviewers(uuid, text, public.notification_category, text, text, jsonb, uuid) from public;

-- -----------------------------------------------------------------------------
-- 3. The Yard: scheduled auction ending-soon & meetup reminders
-- -----------------------------------------------------------------------------
create table if not exists private.yard_auction_reminder_deliveries (
  listing_id           uuid not null references public.yard_listings (id) on delete cascade,
  user_id              uuid not null references public.profiles (id) on delete cascade,
  minutes_before       integer not null check (minutes_before in (60, 15)),
  auction_reopen_count integer not null default 0,
  sent_at              timestamptz not null default now(),
  primary key (listing_id, user_id, minutes_before, auction_reopen_count)
);

create table if not exists private.yard_meetup_reminder_deliveries (
  offer_id  uuid not null references public.yard_offers (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  meetup_at timestamptz not null,
  sent_at   timestamptz not null default now(),
  primary key (offer_id, user_id, meetup_at)
);
create index if not exists yard_auction_reminder_deliveries_user_idx
  on private.yard_auction_reminder_deliveries (user_id);

create index if not exists yard_meetup_reminder_deliveries_user_idx
  on private.yard_meetup_reminder_deliveries (user_id);


create or replace function private.send_yard_auction_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing record;
  v_threshold integer;
  v_leader uuid;
  v_recipient uuid;
  v_claimed integer;
  v_sent integer := 0;
  v_label text;
  v_body text;
begin
  for v_listing in
    select l.id, l.seller_id, l.title, l.current_bid_cents, l.bid_count,
           l.auction_ends_at, l.auction_reopen_count
    from public.yard_listings l
    where l.exchange_type = 'auction'
      and l.status = 'active'
      and l.under_review_at is null
      and l.auction_ends_at > p_now
      and l.auction_ends_at <= p_now + interval '60 minutes'
  loop
    v_threshold := case
      when v_listing.auction_ends_at <= p_now + interval '15 minutes' then 15
      else 60
    end;
    v_label := case when v_threshold = 15 then '15 minutes' else '1 hour' end;

    select b.bidder_id into v_leader
    from public.yard_bids b
    where b.listing_id = v_listing.id
    order by b.amount_cents desc, b.created_at asc
    limit 1;

    for v_recipient in
      select v_listing.seller_id as uid
      union
      select distinct b.bidder_id as uid
      from public.yard_bids b
      where b.listing_id = v_listing.id
    loop
      insert into private.yard_auction_reminder_deliveries
        (listing_id, user_id, minutes_before, auction_reopen_count)
      values (v_listing.id, v_recipient, v_threshold, v_listing.auction_reopen_count)
      on conflict do nothing;
      get diagnostics v_claimed = row_count;
      if v_claimed = 1 then
        if v_recipient = v_listing.seller_id then
          v_body := case
            when v_listing.bid_count > 0 then
              format('Current top bid: $%s (%s %s).',
                     to_char(v_listing.current_bid_cents / 100.0, 'FM999999990.00'),
                     v_listing.bid_count,
                     case when v_listing.bid_count = 1 then 'bid' else 'bids' end)
            else 'No bids yet.'
          end;
        elsif v_recipient = v_leader then
          v_body := format('You’re leading at $%s.',
                           to_char(v_listing.current_bid_cents / 100.0, 'FM999999990.00'));
        else
          v_body := format('Current top bid is $%s. Place a bid before it closes.',
                           to_char(v_listing.current_bid_cents / 100.0, 'FM999999990.00'));
        end if;
        perform private.notify(
          v_recipient,
          'yard',
          format('Auction ending in %s: %s', v_label, v_listing.title),
          v_body,
          jsonb_build_object('route', '/yard/' || v_listing.id)
        );
        v_sent := v_sent + 1;
      end if;
    end loop;
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.send_yard_auction_reminders(timestamptz) from public;

create or replace function private.send_yard_meetup_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_recipient uuid;
  v_claimed integer;
  v_sent integer := 0;
  v_body text;
begin
  for v_row in
    select o.id as offer_id, o.buyer_id, o.meetup_at, o.meetup_place,
           l.seller_id, l.title, l.university_id
    from public.yard_offers o
    join public.yard_listings l on l.id = o.listing_id
    where o.status = 'accepted'
      and o.meetup_at is not null
      and o.meetup_at > p_now
      and o.meetup_at <= p_now + interval '60 minutes'
  loop
    v_body := format(
      'Scheduled for %s%s. Pay or swap in person only.',
      private.format_event_time(v_row.meetup_at, v_row.university_id),
      case when coalesce(btrim(v_row.meetup_place), '') <> '' then ' at ' || btrim(v_row.meetup_place) else '' end
    );
    for v_recipient in
      select v_row.seller_id as uid
      union
      select v_row.buyer_id as uid
    loop
      insert into private.yard_meetup_reminder_deliveries (offer_id, user_id, meetup_at)
      values (v_row.offer_id, v_recipient, v_row.meetup_at)
      on conflict do nothing;
      get diagnostics v_claimed = row_count;
      if v_claimed = 1 then
        perform private.notify(
          v_recipient,
          'yard',
          format('Meetup in 1 hour: %s', v_row.title),
          v_body,
          jsonb_build_object('route', '/yard/offers/' || v_row.offer_id)
        );
        v_sent := v_sent + 1;
      end if;
    end loop;
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.send_yard_meetup_reminders(timestamptz) from public;

create or replace function private.run_yard_reminders(p_now timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auctions integer;
  v_meetups integer;
begin
  v_auctions := private.send_yard_auction_reminders(p_now);
  v_meetups := private.send_yard_meetup_reminders(p_now);
  return jsonb_build_object('auction_reminders', v_auctions, 'meetup_reminders', v_meetups);
end;
$$;
revoke all on function private.run_yard_reminders(timestamptz) from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('get-active-yard-reminders', '* * * * *', 'select private.run_yard_reminders()');
  else
    raise notice 'pg_cron not available here; yard reminders are not scheduled';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. The Yard: auction closed (losing bidders), anti-snipe extension,
--    auto-approved live, auction-win decline wording, and moderator alerts
-- -----------------------------------------------------------------------------
create or replace function private.yard_close_auctions(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_win record;
  v_loser uuid;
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
      for v_loser in
        select distinct b.bidder_id
        from public.yard_bids b
        where b.listing_id = v_listing.id
          and b.bidder_id <> v_win.bidder_id
      loop
        perform private.notify(v_loser, 'yard', format('Auction ended: %s', v_listing.title),
          format('This auction closed at $%s. Better luck next time in The Yard.',
                 to_char(v_win.amount_cents / 100.0, 'FM999999990.00')),
          jsonb_build_object('route', '/yard/' || v_listing.id));
      end loop;
    end if;
    perform private.write_audit(v_listing.university_id, 'yard.auction_closed', 'yard_listings', v_listing.id::text,
      jsonb_build_object('bids', v_listing.bid_count, 'winning_cents', v_win.amount_cents));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function private.yard_close_auctions(timestamptz) from public;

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
  v_recipient uuid;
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

  if v_extended then
    for v_recipient in
      select v_listing.seller_id as uid
      union
      select distinct b.bidder_id as uid
      from public.yard_bids b
      where b.listing_id = v_listing.id
        and b.bidder_id <> auth.uid()
    loop
      perform private.notify(
        v_recipient,
        'yard',
        format('Auction extended: %s', v_listing.title),
        format('A late bid extended the auction to %s.', private.format_event_time(v_new_end, v_listing.university_id)),
        jsonb_build_object('route', '/yard/' || v_listing.id)
      );
    end loop;
  end if;

  return jsonb_build_object('amount_cents', p_amount_cents, 'auction_ends_at', v_new_end, 'extended', v_extended,
                            'bid_count', v_listing.bid_count + 1);
end;
$$;
revoke all on function public.yard_place_bid(uuid, integer) from public, anon;
grant execute on function public.yard_place_bid(uuid, integer) to authenticated;

create or replace function public.yard_respond_offer(
  p_offer_id uuid,
  p_accept boolean,
  p_meetup_spot_id uuid default null,
  p_meetup_at timestamptz default null,
  p_meetup_latitude double precision default null,
  p_meetup_longitude double precision default null,
  p_meetup_place text default null,
  p_meetup_radius_m integer default null
)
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
    jsonb_build_object('listing_id', v_listing.id, 'meetup_spot_id', p_meetup_spot_id, 'place', v_place));
  return 'accepted';
end;
$$;
revoke all on function public.yard_respond_offer(uuid, boolean, uuid, timestamptz, double precision, double precision, text, integer) from public, anon;
grant execute on function public.yard_respond_offer(uuid, boolean, uuid, timestamptz, double precision, double precision, text, integer) to authenticated;

create or replace function public.yard_finish_screening(p_listing_id uuid, p_ai jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_status public.yard_listing_status;
  v_message text;
  v_labels jsonb;
begin
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if v_listing.status <> 'screening' then
    return jsonb_build_object('status', v_listing.status, 'message', v_listing.rejection_reason);
  end if;
  v_labels := coalesce(p_ai -> 'categories', '[]'::jsonb);

  if coalesce((p_ai ->> 'high')::boolean, false) then
    v_status := 'rejected';
    v_message := private.yard_rejection_message(v_labels);
  elsif coalesce((p_ai ->> 'available')::boolean, false) is false
        or coalesce((p_ai ->> 'flagged')::boolean, false)
        or v_listing.screening -> 'rule' ->> 'risk' = 'uncertain' then
    v_status := 'pending_review';
  else
    v_status := 'active';
  end if;

  update public.yard_listings
     set status = v_status,
         screening = v_listing.screening || jsonb_build_object('ai', coalesce(p_ai, '{}'::jsonb)),
         rejection_reason = v_message,
         published_at = case when v_status = 'active' then now() else null end,
         original_ends_at = case when v_status = 'active' then auction_ends_at else original_ends_at end
   where id = v_listing.id;

  if v_status = 'rejected' then
    perform private.write_audit(v_listing.university_id, 'yard.listing_rejected', 'yard_listings',
      v_listing.id::text, jsonb_build_object('by', 'ai_moderation', 'categories', v_labels));
    perform private.yard_add_strike(v_listing.seller_id, v_listing.university_id, v_listing.id, 'auto_rejected');
    perform private.notify(v_listing.seller_id, 'yard', 'Your listing wasn''t published', v_message,
      jsonb_build_object('route', '/yard/' || v_listing.id));
  elsif v_status = 'pending_review' then
    perform private.write_audit(v_listing.university_id, 'yard.listing_held', 'yard_listings',
      v_listing.id::text, jsonb_build_object('ai_available', coalesce((p_ai ->> 'available')::boolean, false),
                                             'rule_risk', v_listing.screening -> 'rule' ->> 'risk'));
    perform private.notify(v_listing.seller_id, 'yard', 'Your listing is being reviewed',
      format('“%s” needs a quick check by a University Admin before it goes live.', v_listing.title),
      jsonb_build_object('route', '/yard/' || v_listing.id));
    perform private.notify_university_reviewers(
      v_listing.university_id,
      'yard.moderate',
      'yard',
      'Yard listing needs review',
      format('“%s” was held for review before going live.', v_listing.title),
      jsonb_build_object('route', '/yard/review'),
      v_listing.seller_id
    );
  else
    perform private.write_audit(v_listing.university_id, 'yard.listing_published', 'yard_listings',
      v_listing.id::text, '{}'::jsonb);
    perform private.notify(v_listing.seller_id, 'yard', format('Your listing is live: %s', v_listing.title),
      'It passed screening and is now visible in The Yard.',
      jsonb_build_object('route', '/yard/' || v_listing.id));
  end if;
  return jsonb_build_object('status', v_status, 'message', v_message);
end;
$$;
revoke all on function public.yard_finish_screening(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.yard_finish_screening(uuid, jsonb) to service_role;

create or replace function public.yard_appeal_listing(p_listing_id uuid, p_note text)
returns public.yard_listing_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_note text := btrim(coalesce(p_note, ''));
begin
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found or v_listing.seller_id is distinct from auth.uid() then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if v_listing.status <> 'rejected' then
    raise exception 'Only rejected listings can be appealed' using errcode = '23514';
  end if;
  if v_listing.appealed_at is not null then
    raise exception 'This listing was already reviewed by a person' using errcode = '23514';
  end if;
  if char_length(v_note) not between 10 and 500 then
    raise exception 'Tell the reviewer why it’s allowed (10–500 characters)' using errcode = '22023';
  end if;
  if private.yard_screen(v_note) ->> 'risk' = 'high' then
    raise exception 'Your note includes something The Yard doesn''t allow' using errcode = '22023';
  end if;
  update public.yard_listings
     set status = 'pending_review', appeal_note = v_note, appealed_at = now()
   where id = v_listing.id;
  perform private.write_audit(v_listing.university_id, 'yard.listing_appealed', 'yard_listings',
    v_listing.id::text, '{}'::jsonb);
  perform private.notify_university_reviewers(
    v_listing.university_id,
    'yard.moderate',
    'yard',
    'Yard listing appeal submitted',
    format('A seller appealed the rejection of “%s”.', v_listing.title),
    jsonb_build_object('route', '/yard/review'),
    v_listing.seller_id
  );
  return 'pending_review';
end;
$$;
revoke all on function public.yard_appeal_listing(uuid, text) from public, anon;
grant execute on function public.yard_appeal_listing(uuid, text) to authenticated;

create or replace function public.yard_report_listing(
  p_listing_id uuid,
  p_reason public.yard_report_reason,
  p_details text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_listing public.yard_listings;
  v_details text := btrim(coalesce(p_details, ''));
  v_id uuid;
  v_auto_hidden boolean := false;
begin
  select * into v_limits from private.yard_limits();
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found or not private.has_permission('reports.create', v_listing.university_id) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if not private.yard_listing_visible(v_listing.id, v_listing.university_id, v_listing.seller_id,
                                      v_listing.seller_kind, v_listing.status, v_listing.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if v_listing.seller_id = auth.uid() then
    raise exception 'You can''t report your own listing' using errcode = '22023';
  end if;
  if char_length(v_details) > 500 then
    raise exception 'Keep details under 500 characters' using errcode = '22023';
  end if;
  if p_reason = 'other' and v_details = '' then
    raise exception 'Tell us what''s wrong' using errcode = '22023';
  end if;
  if (select count(*) from public.yard_reports r
      where r.reporter_id = auth.uid() and r.created_at > now() - interval '1 day') >= v_limits.reports_per_day then
    raise exception 'You can send up to % reports a day', v_limits.reports_per_day using errcode = '54000';
  end if;
  if exists (select 1 from public.yard_reports r
             where r.reporter_id = auth.uid() and r.listing_id = v_listing.id and r.status = 'open') then
    raise exception 'You already reported this listing' using errcode = '23505';
  end if;
  insert into public.yard_reports (university_id, reporter_id, listing_id, seller_id, listing_excerpt, reason, details)
  values (v_listing.university_id, auth.uid(), v_listing.id, v_listing.seller_id,
          left(v_listing.title || ' — ' || v_listing.description, 300), p_reason, v_details)
  returning id into v_id;
  if v_listing.under_review_at is null and (
       select count(distinct r.reporter_id) from public.yard_reports r
       where r.listing_id = v_listing.id and r.status = 'open') >= v_limits.report_hide_threshold then
    update public.yard_listings set under_review_at = now() where id = v_listing.id;
    v_auto_hidden := true;
    perform private.write_audit(v_listing.university_id, 'yard.listing_under_review', 'yard_listings',
      v_listing.id::text, jsonb_build_object('seller_id', v_listing.seller_id));
  end if;

  if v_auto_hidden then
    perform private.notify_university_reviewers(
      v_listing.university_id,
      'yard.moderate',
      'yard',
      'Yard listing auto-hidden by reports',
      format('Multiple reports hid “%s” pending moderator review.', v_listing.title),
      jsonb_build_object('route', '/yard/review'),
      auth.uid()
    );
  else
    perform private.notify_university_reviewers(
      v_listing.university_id,
      'yard.moderate',
      'yard',
      'Yard listing reported',
      format('A member reported “%s” in The Yard.', v_listing.title),
      jsonb_build_object('route', '/yard/review'),
      auth.uid()
    );
  end if;
  return v_id;
end;
$$;
revoke all on function public.yard_report_listing(uuid, public.yard_report_reason, text) from public, anon;
grant execute on function public.yard_report_listing(uuid, public.yard_report_reason, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Admin & Owner review queue triggers
-- -----------------------------------------------------------------------------
create or replace function private.notify_pending_account_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.notify_university_reviewers(
    new.university_id,
    'users.manage',
    'account',
    'New account waiting for verification',
    format('%s (%s) signed up and needs verification.',
           coalesce(nullif(btrim(new.display_name), ''), 'A new member'),
           replace(new.account_type::text, '_', ' ')),
    jsonb_build_object('route', '/review-accounts'),
    new.id
  );
  return new;
end;
$$;
revoke all on function private.notify_pending_account_verification() from public;

drop trigger if exists profiles_notify_pending_verification on public.profiles;
create trigger profiles_notify_pending_verification
  after insert on public.profiles
  for each row
  when (new.verification_status = 'pending')
  execute function private.notify_pending_account_verification();

create or replace function private.notify_active_member_application_submitted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_applicant text;
begin
  select coalesce(nullif(btrim(p.display_name), ''), 'A student')
    into v_applicant
  from public.profiles p
  where p.id = new.applicant_id;

  perform private.notify_university_reviewers(
    new.university_id,
    'applications.review_active_member',
    'account',
    'New Active Member application',
    format('%s applied for %s.', coalesce(v_applicant, 'A student'), new.organization_name),
    jsonb_build_object('route', '/review-applications'),
    new.applicant_id
  );
  return new;
end;
$$;
revoke all on function private.notify_active_member_application_submitted() from public;

drop trigger if exists active_member_applications_notify_reviewers on public.active_member_applications;
create trigger active_member_applications_notify_reviewers
  after insert on public.active_member_applications
  for each row
  when (new.status = 'pending')
  execute function private.notify_active_member_application_submitted();

create or replace function private.notify_org_contact_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_name text;
begin
  if tg_op = 'UPDATE' and old.status = 'pending' then
    return new;
  end if;
  select o.name into v_org_name from public.organizations o where o.id = new.organization_id;
  perform private.notify_university_reviewers(
    new.university_id,
    'moderation.manage',
    'organizations',
    'Organization contact details need review',
    format('%s submitted contact details for review.', coalesce(v_org_name, 'An organization')),
    jsonb_build_object('route', '/review-organization-contacts'),
    new.submitted_by
  );
  return new;
end;
$$;
revoke all on function private.notify_org_contact_review() from public;

drop trigger if exists organization_contacts_notify_reviewers on public.organization_contacts;
create trigger organization_contacts_notify_reviewers
  after insert or update of status on public.organization_contacts
  for each row
  when (new.status = 'pending')
  execute function private.notify_org_contact_review();

create or replace function private.notify_post_held_for_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.moderation_status = 'pending_review' then
    return new;
  end if;
  perform private.notify_university_reviewers(
    new.university_id,
    'posts.moderate',
    'posts',
    'Post held for review',
    'A post was held by pre-publish screening and needs moderator review.',
    jsonb_build_object('route', '/admin/post-review'),
    new.author_id
  );
  return new;
end;
$$;
revoke all on function private.notify_post_held_for_review() from public;

drop trigger if exists posts_notify_held_reviewers on public.posts;
create trigger posts_notify_held_reviewers
  after insert or update of moderation_status on public.posts
  for each row
  when (new.moderation_status = 'pending_review')
  execute function private.notify_post_held_for_review();

create or replace function private.notify_content_report_submitted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.notify_university_reviewers(
    new.university_id,
    'moderation.manage',
    'account',
    format('New %s report', replace(new.target_kind, '_', ' ')),
    'A member submitted a safety report that needs review.',
    jsonb_build_object('route', '/review-reports'),
    new.reporter_id
  );
  return new;
end;
$$;
revoke all on function private.notify_content_report_submitted() from public;

drop trigger if exists content_reports_notify_reviewers on public.content_reports;
create trigger content_reports_notify_reviewers
  after insert on public.content_reports
  for each row
  execute function private.notify_content_report_submitted();

create or replace function private.notify_post_auto_hidden()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.notify_university_reviewers(
    new.university_id,
    'moderation.manage',
    'posts',
    'Post auto-hidden by reports',
    'Multiple reports hid a post pending moderator review.',
    jsonb_build_object('route', '/review-reports'),
    new.author_id
  );
  return new;
end;
$$;
revoke all on function private.notify_post_auto_hidden() from public;

drop trigger if exists posts_notify_auto_hidden_reviewers on public.posts;
create trigger posts_notify_auto_hidden_reviewers
  after update of under_review_at on public.posts
  for each row
  when (old.under_review_at is null and new.under_review_at is not null)
  execute function private.notify_post_auto_hidden();

create or replace function private.notify_event_auto_hidden()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.notify_university_reviewers(
    new.university_id,
    'moderation.manage',
    'event_changes',
    'Event auto-hidden by reports',
    format('Multiple reports hid “%s” pending moderator review.', new.title),
    jsonb_build_object('route', '/review-reports'),
    new.created_by
  );
  return new;
end;
$$;
revoke all on function private.notify_event_auto_hidden() from public;

drop trigger if exists events_notify_auto_hidden_reviewers on public.events;
create trigger events_notify_auto_hidden_reviewers
  after update of under_review_at on public.events
  for each row
  when (old.under_review_at is null and new.under_review_at is not null)
  execute function private.notify_event_auto_hidden();

-- -----------------------------------------------------------------------------
-- 6. Events & Organizations lifecycle triggers
-- -----------------------------------------------------------------------------
create or replace function private.notify_event_deleted_registrants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
begin
  for v_uid in
    select er.user_id
    from public.event_registrations er
    where er.event_id = old.id
      and er.user_id is distinct from auth.uid()
  loop
    perform private.notify(
      v_uid,
      'event_changes',
      format('Event removed: %s', old.title),
      'This event was removed from the schedule.',
      jsonb_build_object('route', '/events')
    );
  end loop;
  return old;
end;
$$;
revoke all on function private.notify_event_deleted_registrants() from public;

drop trigger if exists events_notify_registrants_on_delete on public.events;
create trigger events_notify_registrants_on_delete
  before delete on public.events
  for each row
  when (old.status = 'published' and old.ends_at > now())
  execute function private.notify_event_deleted_registrants();

create or replace function private.notify_organization_officer_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_name text;
begin
  if old.user_id is not distinct from auth.uid() then
    return old;
  end if;
  select o.name into v_org_name from public.organizations o where o.id = old.organization_id;
  if v_org_name is null then
    -- Organization itself was deleted; skip officer-removal notice.
    return old;
  end if;
  perform private.notify(
    old.user_id,
    'organizations',
    format('Removed as officer of %s', v_org_name),
    'You are no longer listed as an officer for this organization.',
    jsonb_build_object('route', '/organizations/' || old.organization_id)
  );
  return old;
end;
$$;
revoke all on function private.notify_organization_officer_removed() from public;

drop trigger if exists organization_members_notify_removed on public.organization_members;
create trigger organization_members_notify_removed
  after delete on public.organization_members
  for each row
  when (old.role = 'officer')
  execute function private.notify_organization_officer_removed();

create or replace function private.notify_organization_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.notify_university_reviewers(
    new.university_id,
    'university.manage_settings',
    'organizations',
    'New organization created',
    format('“%s” was created on your campus.', new.name),
    jsonb_build_object('route', '/organizations/' || new.id),
    new.owner_id
  );
  return new;
end;
$$;
revoke all on function private.notify_organization_created() from public;

drop trigger if exists organizations_notify_created on public.organizations;
create trigger organizations_notify_created
  after insert on public.organizations
  for each row
  execute function private.notify_organization_created();
