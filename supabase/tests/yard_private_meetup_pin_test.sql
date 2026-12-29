-- =============================================================================
-- The Yard: the meetup pin is private once a sale is confirmed (migration 7200).
-- Buyer, seller, another student, a University Admin (Yard moderator), anon, and an Owner.
-- One transaction, rolled back.
-- =============================================================================
begin;

create schema test_helpers;
create function test_helpers.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
create function test_helpers.act_as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end $$;
create function test_helpers.reset_actor() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function test_helpers.expect_error(p_sql text, p_label text, p_like text default null)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_like is not null and sqlerrm not like p_like then
      raise exception 'FAILED: % (wrong error: %)', p_label, sqlerrm;
    end if;
    raise notice 'ok (blocked): % [%]', p_label, sqlerrm;
    return;
  end;
  raise exception 'FAILED: expected error for: %', p_label;
end $$;
create function test_helpers.expect(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then
    raise exception 'FAILED: %', p_label;
  end if;
  raise notice 'ok: %', p_label;
end $$;
create function test_helpers.sign_up(p_id uuid, p_email text, p_meta jsonb)
returns void language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (p_id, p_email, now(),
          p_meta || jsonb_build_object('university_id',
            (select id::text from public.universities where slug = 'central-state')));
end $$;
grant usage on schema test_helpers to anon, authenticated, service_role;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);

-- 1 seller, 2 buyer, 3 other student, 4 university admin (Yard moderator), 5 owner, 6 losing bidder-ish other buyer
select test_helpers.sign_up('a7200000-0000-0000-0000-000000000001', 'seller-pin.csu@centralstate.edu', '{"account_type":"student","display_name":"Pin Seller","graduation_year":2027}');
select test_helpers.sign_up('a7200000-0000-0000-0000-000000000002', 'buyer-pin.csu@centralstate.edu', '{"account_type":"student","display_name":"Pin Buyer","graduation_year":2028}');
select test_helpers.sign_up('a7200000-0000-0000-0000-000000000003', 'other-pin.csu@centralstate.edu', '{"account_type":"student","display_name":"Other Student","graduation_year":2027}');
select test_helpers.sign_up('a7200000-0000-0000-0000-000000000004', 'admin-pin.csu@centralstate.edu', '{"account_type":"student","display_name":"Pin Admin"}');
select test_helpers.sign_up('a7200000-0000-0000-0000-000000000005', 'owner-pin@example.com', '{"account_type":"alumni","display_name":"Pin Owner","graduation_year":2020}');
select test_helpers.sign_up('a7200000-0000-0000-0000-000000000006', 'otherbuyer-pin.csu@centralstate.edu', '{"account_type":"student","display_name":"Other Buyer","graduation_year":2027}');
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like 'a7200000-0000-0000-0000-0000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, 'a7200000-0000-0000-0000-000000000004');
select private.grant_app_owner_by_email('owner-pin@example.com', 'Test owner');
select test_helpers.expect(exists (select 1 from public.app_owners where user_id = 'a7200000-0000-0000-0000-000000000005' and revoked_at is null),
  'The test Owner is an Owner');

select set_config('test.cat', (select id::text from public.yard_categories where slug = 'textbooks' and university_id is null), false);

-- Listing with a public suggested meetup pin (unchanged behaviour), sold to the buyer.
insert into public.yard_listings (id, university_id, seller_id, seller_kind, kind, category_id, exchange_type, title,
                                  description, condition, price_cents, status, published_at,
                                  meetup_place, meetup_latitude, meetup_longitude)
values ('b7200000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid,
        'a7200000-0000-0000-0000-000000000001', 'member', 'item', current_setting('test.cat')::uuid, 'sell',
        'Pin privacy textbook', 'A textbook used to test meetup pin privacy.', 'good', 2500, 'active', now(),
        'Student Center steps', 39.7169, -83.8793);

select test_helpers.act_as('a7200000-0000-0000-0000-000000000002');
select set_config('test.offer', public.yard_make_offer('b7200000-0000-0000-0000-000000000001')::text, false);
select test_helpers.act_as('a7200000-0000-0000-0000-000000000006');
select set_config('test.offer_other', public.yard_make_offer('b7200000-0000-0000-0000-000000000001')::text, false);

-- Seller accepts the buyer's offer and drops the meetup pin: the sale is confirmed.
select test_helpers.act_as('a7200000-0000-0000-0000-000000000001');
select test_helpers.expect(public.yard_respond_offer(current_setting('test.offer')::uuid, true, null,
  now() + interval '2 hours', 39.71685, -83.87905, 'Library front steps', 75) = 'accepted',
  'The seller accepts and drops the meetup pin');
select test_helpers.reset_actor();
select test_helpers.expect((select status from public.yard_listings where id = 'b7200000-0000-0000-0000-000000000001') = 'reserved',
  'The listing is reserved once the sale is confirmed');
select test_helpers.expect((select meetup_place from public.yard_offers where id = current_setting('test.offer')::uuid) = 'Library front steps',
  'The pin is stored on the offer');

-- ---------------------------------------------------------------------------
-- Direct table reads: nobody gets the pin columns through the Data API
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a7200000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select meetup_latitude, meetup_longitude from public.yard_offers$q$,
  'Buyer cannot select pin coordinates straight from yard_offers', '%permission denied%');
select test_helpers.expect_error($q$select * from public.yard_offers$q$,
  'Buyer cannot select * from yard_offers', '%permission denied%');
select test_helpers.expect((select count(*) from public.yard_offers where id = current_setting('test.offer')::uuid) = 1,
  'Buyer can still read the non-location columns of their offer');

select test_helpers.act_as('a7200000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select meetup_place from public.yard_offers$q$,
  'Seller cannot select the pin place straight from yard_offers', '%permission denied%');

select test_helpers.act_as('a7200000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) from public.yard_offers where listing_id = 'b7200000-0000-0000-0000-000000000001') = 2,
  'A Yard moderator still sees the offers of their university (moderation keeps working)');
select test_helpers.expect_error($q$select meetup_latitude, meetup_longitude, meetup_place, meetup_spot_id, meetup_radius_m from public.yard_offers$q$,
  'A Yard moderator cannot read the meetup pin columns', '%permission denied%');
select test_helpers.expect_error($q$select * from public.yard_offers$q$,
  'A Yard moderator cannot select * from yard_offers', '%permission denied%');

select test_helpers.act_as('a7200000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) from public.yard_offers where listing_id = 'b7200000-0000-0000-0000-000000000001') = 0,
  'Another student sees no offers on the listing');
select test_helpers.expect_error($q$select meetup_latitude from public.yard_offers$q$,
  'Another student cannot read the meetup pin columns', '%permission denied%');

select test_helpers.act_as_anon();
select test_helpers.expect_error($q$select * from public.yard_offers$q$,
  'Anon cannot read yard_offers', '%permission denied%');
select test_helpers.expect_error($q$select meetup_latitude from public.yard_offers$q$,
  'Anon cannot read the meetup pin columns', '%permission denied%');
select test_helpers.expect_error($q$select public.yard_offer(current_setting('test.offer')::uuid)$q$,
  'Anon cannot call yard_offer', '%permission denied%');
select test_helpers.expect_error($q$select public.yard_listing_offers('b7200000-0000-0000-0000-000000000001')$q$,
  'Anon cannot call yard_listing_offers', '%permission denied%');

-- ---------------------------------------------------------------------------
-- yard_offer(): buyer and seller see the pin
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a7200000-0000-0000-0000-000000000002');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) -> 'meetup_spot' ->> 'name') = 'Library front steps'
  and (public.yard_offer(current_setting('test.offer')::uuid) -> 'meetup_spot' ->> 'latitude')::float8 = 39.71685
  and (public.yard_offer(current_setting('test.offer')::uuid) -> 'meetup_spot' ->> 'longitude')::float8 = -83.87905,
  'The buyer sees the meetup pin');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) ->> 'viewer_role') = 'buyer',
  'The buyer is marked as the buyer');

select test_helpers.act_as('a7200000-0000-0000-0000-000000000001');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) -> 'meetup_spot' ->> 'name') = 'Library front steps',
  'The seller sees the meetup pin');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) ->> 'viewer_role') = 'seller',
  'The seller is marked as the seller');
select test_helpers.expect((select meetup_spot_name from public.yard_listing_offers('b7200000-0000-0000-0000-000000000001')
  where id = current_setting('test.offer')::uuid) = 'Library front steps',
  'The seller still sees the meetup place in the listing offer list');

-- ---------------------------------------------------------------------------
-- Everyone else is refused
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a7200000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$select public.yard_offer(current_setting('test.offer')::uuid)$q$,
  'Another student cannot open the meetup', '%Offer not found%');
select test_helpers.expect_error($q$select public.yard_listing_offers('b7200000-0000-0000-0000-000000000001')$q$,
  'Another student cannot list the offers', '%Listing not found%');

select test_helpers.act_as('a7200000-0000-0000-0000-000000000006');
select test_helpers.expect_error($q$select public.yard_offer(current_setting('test.offer')::uuid)$q$,
  'Another buyer on the same listing cannot open the accepted meetup', '%Offer not found%');
select test_helpers.expect((public.yard_offer(current_setting('test.offer_other')::uuid) -> 'meetup_spot') is null
  or (public.yard_offer(current_setting('test.offer_other')::uuid) -> 'meetup_spot') = 'null'::jsonb,
  'The other buyer''s own (closed) offer carries no meetup pin');

select test_helpers.act_as('a7200000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$select public.yard_offer(current_setting('test.offer')::uuid)$q$,
  'A University Admin who is not an Owner cannot open the meetup', '%Offer not found%');
select test_helpers.expect((select count(*) from public.yard_listing_offers('b7200000-0000-0000-0000-000000000001')) = 2,
  'A Yard moderator can still list the offers for moderation');
select test_helpers.expect((select bool_and(meetup_spot_name is null and meetup_spot_id is null)
  from public.yard_listing_offers('b7200000-0000-0000-0000-000000000001')),
  'A Yard moderator does not get the meetup place or spot in the offer list');

-- ---------------------------------------------------------------------------
-- Owners keep full read access
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a7200000-0000-0000-0000-000000000005');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) -> 'meetup_spot' ->> 'name') = 'Library front steps',
  'An Owner can see the meetup pin');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) ->> 'viewer_role') = 'owner',
  'An Owner who is not part of the exchange is marked as owner');
select test_helpers.expect((select meetup_spot_name from public.yard_listing_offers('b7200000-0000-0000-0000-000000000001')
  where id = current_setting('test.offer')::uuid) = 'Library front steps',
  'An Owner sees the meetup place in the listing offer list');

-- ---------------------------------------------------------------------------
-- Audit log no longer stores the meetup place
-- ---------------------------------------------------------------------------
select test_helpers.reset_actor();
select test_helpers.expect(not exists (select 1 from public.audit_log where action = 'yard.offer_accepted'
  and (metadata ? 'place' or metadata ? 'meetup_spot_id')),
  'The acceptance audit entry does not record the meetup place or spot');

-- ---------------------------------------------------------------------------
-- Notifications: only the buyer and seller get meetup notifications, and none carry coordinates
-- ---------------------------------------------------------------------------
select test_helpers.expect(exists (select 1 from public.notifications
  where user_id = 'a7200000-0000-0000-0000-000000000002' and title like 'Accepted:%'),
  'The buyer is told the offer was accepted');
select test_helpers.expect(not exists (select 1 from public.notifications
  where user_id not in ('a7200000-0000-0000-0000-000000000001', 'a7200000-0000-0000-0000-000000000002')
    and (body like '%Library front steps%' or title like '%Library front steps%')),
  'No one other than the buyer and seller gets a notification naming the meetup place');
select test_helpers.expect(not exists (select 1 from public.notifications
  where data::text like '%39.71685%' or data::text like '%meetup%'),
  'Notification data carries no meetup coordinates');
select test_helpers.expect(not exists (select 1 from pg_publication_tables
  where pubname = 'supabase_realtime' and tablename in ('yard_offers', 'yard_listings')),
  'Yard offers and listings are not in the realtime publication');

-- ---------------------------------------------------------------------------
-- Listing custom suggested meetup pin: private (see yard_listing_suggested_meetup_test.sql)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a7200000-0000-0000-0000-000000000003');
select test_helpers.expect((public.yard_listing('b7200000-0000-0000-0000-000000000001') ->> 'meetup_place') is null,
  'After the sale, another student no longer sees the listing''s custom suggested meetup pin');

-- ---------------------------------------------------------------------------
-- After the exchange is completed, the pin stays private
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a7200000-0000-0000-0000-000000000001');
select test_helpers.expect(public.yard_complete_offer(current_setting('test.offer')::uuid) = 'completed',
  'The seller marks the exchange done');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) -> 'meetup_spot' ->> 'name') = 'Library front steps',
  'The seller still sees the pin after completion');
select test_helpers.act_as('a7200000-0000-0000-0000-000000000002');
select test_helpers.expect((public.yard_offer(current_setting('test.offer')::uuid) -> 'meetup_spot' ->> 'name') = 'Library front steps',
  'The buyer still sees the pin after completion');
select test_helpers.act_as('a7200000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$select public.yard_offer(current_setting('test.offer')::uuid)$q$,
  'Another student still cannot open the completed meetup', '%Offer not found%');
select test_helpers.act_as('a7200000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$select meetup_place from public.yard_offers$q$,
  'A Yard moderator still cannot read the pin columns after completion', '%permission denied%');
select test_helpers.expect((select bool_and(meetup_spot_name is null)
  from public.yard_listing_offers('b7200000-0000-0000-0000-000000000001')),
  'A Yard moderator still does not get the meetup place after completion');

select 'yard private meetup pin tests passed';
rollback;
