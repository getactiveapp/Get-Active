-- =============================================================================
-- The Yard: listing suggested meetup privacy (migration 7300).
-- General = predefined campus spot (meetup_spot_id). Specific = seller's custom pin/place
-- (meetup_place, meetup_latitude, meetup_longitude).
-- Buyer, seller, another student, another buyer whose offer was not accepted, a University
-- Admin (Yard moderator), anon, and an Owner; before and after the sale is confirmed.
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

-- 1 seller, 2 buyer, 3 other student, 4 university admin (Yard moderator), 5 owner, 6 other buyer
select test_helpers.sign_up('a7300000-0000-0000-0000-000000000001', 'seller-spot.csu@centralstate.edu', '{"account_type":"student","display_name":"Spot Seller","graduation_year":2027}');
select test_helpers.sign_up('a7300000-0000-0000-0000-000000000002', 'buyer-spot.csu@centralstate.edu', '{"account_type":"student","display_name":"Spot Buyer","graduation_year":2028}');
select test_helpers.sign_up('a7300000-0000-0000-0000-000000000003', 'other-spot.csu@centralstate.edu', '{"account_type":"student","display_name":"Other Student","graduation_year":2027}');
select test_helpers.sign_up('a7300000-0000-0000-0000-000000000004', 'admin-spot.csu@centralstate.edu', '{"account_type":"student","display_name":"Spot Admin"}');
select test_helpers.sign_up('a7300000-0000-0000-0000-000000000005', 'owner-spot@example.com', '{"account_type":"alumni","display_name":"Spot Owner","graduation_year":2020}');
select test_helpers.sign_up('a7300000-0000-0000-0000-000000000006', 'otherbuyer-spot.csu@centralstate.edu', '{"account_type":"student","display_name":"Other Buyer","graduation_year":2027}');
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like 'a7300000-0000-0000-0000-0000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, 'a7300000-0000-0000-0000-000000000004');
select private.grant_app_owner_by_email('owner-spot@example.com', 'Test owner');

select set_config('test.cat', (select id::text from public.yard_categories where slug = 'textbooks' and university_id is null), false);
insert into public.yard_meetup_spots (id, university_id, name, details, latitude, longitude)
values ('c7300000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, 'Student Union lobby', 'By the front desk', 39.7150, -83.8800);

-- Listing G: general predefined spot. Listing S: specific custom pin with a free-text name.
insert into public.yard_listings (id, university_id, seller_id, seller_kind, kind, category_id, exchange_type, title,
                                  description, condition, price_cents, status, published_at, meetup_spot_id)
values ('b7300000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid,
        'a7300000-0000-0000-0000-000000000001', 'member', 'item', current_setting('test.cat')::uuid, 'sell',
        'General spot lamp', 'A desk lamp with a predefined suggested spot.', 'good', 1500, 'active', now(),
        'c7300000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, seller_kind, kind, category_id, exchange_type, title,
                                  description, condition, price_cents, status, published_at,
                                  meetup_place, meetup_latitude, meetup_longitude)
values ('b7300000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid,
        'a7300000-0000-0000-0000-000000000001', 'member', 'item', current_setting('test.cat')::uuid, 'sell',
        'Custom pin chair', 'A chair with a custom suggested meetup pin.', 'good', 2000, 'active', now(),
        'Dorm B side door', 39.71777, -83.87111);

select test_helpers.expect((select relkind from pg_class where oid = 'public.yard_listings'::regclass) = 'v',
  'public.yard_listings is the masking view');
select test_helpers.expect(not has_table_privilege('authenticated', 'private.yard_listings', 'SELECT')
  and not has_column_privilege('authenticated', 'private.yard_listings', 'meetup_place', 'SELECT')
  and not has_column_privilege('authenticated', 'private.yard_listings', 'meetup_latitude', 'SELECT')
  and not has_column_privilege('authenticated', 'private.yard_listings', 'meetup_spot_id', 'SELECT'),
  'Signed-in users cannot read the underlying listings table meetup columns');

-- ---------------------------------------------------------------------------
-- Before the sale
-- ---------------------------------------------------------------------------
-- Other student
select test_helpers.act_as('a7300000-0000-0000-0000-000000000003');
select test_helpers.expect((select meetup_spot_id from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001')
  = 'c7300000-0000-0000-0000-000000000001', 'Before the sale, another student sees the general spot on the table view');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000001') -> 'meetup_spot' ->> 'name') = 'Student Union lobby',
  'Before the sale, another student sees the general spot on listing detail');
select test_helpers.expect((select meetup_spot_name from public.yard_browse('General spot lamp') where id = 'b7300000-0000-0000-0000-000000000001') = 'Student Union lobby',
  'Before the sale, browse shows the general spot');
select test_helpers.expect((select meetup_place is null and meetup_latitude is null and meetup_longitude is null
  from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'Before the sale, another student cannot read the custom pin from the table view');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000002') ->> 'meetup_place') is null
  and (public.yard_listing('b7300000-0000-0000-0000-000000000002') ->> 'meetup_latitude') is null
  and (public.yard_listing('b7300000-0000-0000-0000-000000000002') ->> 'meetup_longitude') is null,
  'Before the sale, listing detail hides the custom pin from another student');
select test_helpers.expect((select meetup_spot_name from public.yard_browse('Custom pin chair') where id = 'b7300000-0000-0000-0000-000000000002') is null,
  'Before the sale, browse does not show the custom place name');
select test_helpers.expect_error($q$select meetup_place from private.yard_listings$q$,
  'Another student cannot read the underlying table', '%permission denied%');

-- Moderator
select test_helpers.act_as('a7300000-0000-0000-0000-000000000004');
select test_helpers.expect((select meetup_spot_id from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001')
  = 'c7300000-0000-0000-0000-000000000001', 'Before the sale, a Yard moderator sees the general spot');
select test_helpers.expect((select meetup_place is null and meetup_latitude is null
  from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'Before the sale, a Yard moderator cannot read the custom pin');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000002') ->> 'meetup_latitude') is null,
  'Before the sale, listing detail hides the custom pin from a Yard moderator');

-- Seller
select test_helpers.act_as('a7300000-0000-0000-0000-000000000001');
select test_helpers.expect((select meetup_place = 'Dorm B side door' and meetup_latitude = 39.71777
  from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'The seller sees their own custom pin (editing still works)');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000002') ->> 'meetup_place') = 'Dorm B side door',
  'Listing detail shows the seller their own custom pin');

-- Owner
select test_helpers.act_as('a7300000-0000-0000-0000-000000000005');
select test_helpers.expect((select meetup_place = 'Dorm B side door' and meetup_longitude = -83.87111
  from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'An Owner can read the custom pin (read-only owner access)');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000002') ->> 'meetup_place') = 'Dorm B side door',
  'Listing detail shows an Owner the custom pin');

-- Anon
select test_helpers.act_as_anon();
select test_helpers.expect_error($q$select meetup_place, meetup_latitude from public.yard_listings$q$,
  'Anon cannot read listings', '%permission denied%');
select test_helpers.expect_error($q$select meetup_place from private.yard_listings$q$,
  'Anon cannot read the underlying table', '%permission denied%');

-- Offers, not yet accepted
select test_helpers.act_as('a7300000-0000-0000-0000-000000000002');
select set_config('test.g_offer', public.yard_make_offer('b7300000-0000-0000-0000-000000000001')::text, false);
select set_config('test.s_offer', public.yard_make_offer('b7300000-0000-0000-0000-000000000002')::text, false);
select test_helpers.expect((select meetup_latitude is null from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'Before acceptance, a buyer with a pending offer cannot see the custom pin');
select test_helpers.act_as('a7300000-0000-0000-0000-000000000006');
select set_config('test.g_other', public.yard_make_offer('b7300000-0000-0000-0000-000000000001')::text, false);
select set_config('test.s_other', public.yard_make_offer('b7300000-0000-0000-0000-000000000002')::text, false);

-- Seller edits the custom listing's title? content edits are fine; also confirm seller update keeps pin.
select test_helpers.act_as('a7300000-0000-0000-0000-000000000001');
select test_helpers.expect((select meetup_spot_id from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001')
  = 'c7300000-0000-0000-0000-000000000001', 'The seller sees the general spot on their listing');

-- Accept both offers
select test_helpers.expect(public.yard_respond_offer(current_setting('test.g_offer')::uuid, true,
  'c7300000-0000-0000-0000-000000000001', now() + interval '2 hours') = 'accepted',
  'The seller accepts the buyer on the general-spot listing');
select test_helpers.expect(public.yard_respond_offer(current_setting('test.s_offer')::uuid, true, null,
  now() + interval '2 hours', 39.71777, -83.87111, 'Dorm B side door', 75) = 'accepted',
  'The seller accepts the buyer on the custom-pin listing');
select test_helpers.reset_actor();
select test_helpers.expect((select bool_and(status = 'reserved') from public.yard_listings
  where id in ('b7300000-0000-0000-0000-000000000001', 'b7300000-0000-0000-0000-000000000002')),
  'Both listings are reserved once the sales are confirmed');

-- ---------------------------------------------------------------------------
-- After the sale is confirmed
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a7300000-0000-0000-0000-000000000003');
select test_helpers.expect((select meetup_spot_id is null from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001'),
  'After the sale, another student cannot read the general spot from the table view');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000001') -> 'meetup_spot') = 'null'::jsonb,
  'After the sale, listing detail hides the general spot from another student');
select test_helpers.expect((select meetup_place is null and meetup_latitude is null and meetup_longitude is null
  from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'After the sale, another student still cannot read the custom pin');

select test_helpers.act_as('a7300000-0000-0000-0000-000000000006');
select test_helpers.expect((select meetup_spot_id is null from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001'),
  'After the sale, a buyer whose offer was not accepted cannot read the general spot');
select test_helpers.expect((select meetup_latitude is null from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'After the sale, a buyer whose offer was not accepted cannot read the custom pin');

select test_helpers.act_as('a7300000-0000-0000-0000-000000000004');
select test_helpers.expect((select meetup_spot_id is null from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001'),
  'After the sale, a Yard moderator cannot read the general spot');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000001') -> 'meetup_spot') = 'null'::jsonb,
  'After the sale, listing detail hides the general spot from a Yard moderator');
select test_helpers.expect((select meetup_place is null and meetup_latitude is null
  from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'After the sale, a Yard moderator cannot read the custom pin');

select test_helpers.act_as('a7300000-0000-0000-0000-000000000002');
select test_helpers.expect((select meetup_spot_id from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001')
  = 'c7300000-0000-0000-0000-000000000001', 'After the sale, the buyer still sees the general spot');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000001') -> 'meetup_spot' ->> 'name') = 'Student Union lobby',
  'After the sale, listing detail shows the buyer the general spot');
select test_helpers.expect((select meetup_place = 'Dorm B side door' and meetup_latitude = 39.71777
  from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002'),
  'After the sale, the buyer sees the custom pin');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000002') ->> 'meetup_place') = 'Dorm B side door',
  'After the sale, listing detail shows the buyer the custom pin');

select test_helpers.act_as('a7300000-0000-0000-0000-000000000001');
select test_helpers.expect((select meetup_spot_id from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001')
  = 'c7300000-0000-0000-0000-000000000001', 'After the sale, the seller still sees the general spot');
select test_helpers.expect((select meetup_place from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002') = 'Dorm B side door',
  'After the sale, the seller still sees the custom pin');

select test_helpers.act_as('a7300000-0000-0000-0000-000000000005');
select test_helpers.expect((select meetup_spot_id from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000001')
  = 'c7300000-0000-0000-0000-000000000001', 'After the sale, an Owner still sees the general spot');
select test_helpers.expect((select meetup_place from public.yard_listings where id = 'b7300000-0000-0000-0000-000000000002') = 'Dorm B side door',
  'After the sale, an Owner still sees the custom pin');

select test_helpers.act_as_anon();
select test_helpers.expect_error($q$select meetup_spot_id from public.yard_listings$q$,
  'After the sale, anon still cannot read listings', '%permission denied%');

-- Completed: still private
select test_helpers.act_as('a7300000-0000-0000-0000-000000000001');
select test_helpers.expect(public.yard_complete_offer(current_setting('test.g_offer')::uuid) = 'completed',
  'The seller marks the general-spot exchange done');
select test_helpers.act_as('a7300000-0000-0000-0000-000000000004');
select test_helpers.expect(not exists (select 1 from public.yard_listings
  where id = 'b7300000-0000-0000-0000-000000000001' and meetup_spot_id is not null),
  'After completion, a Yard moderator still cannot read the general spot');
select test_helpers.act_as('a7300000-0000-0000-0000-000000000002');
select test_helpers.expect((public.yard_listing('b7300000-0000-0000-0000-000000000001') -> 'meetup_spot' ->> 'name') = 'Student Union lobby',
  'After completion, the buyer still sees the general spot');

select test_helpers.expect(not exists (select 1 from pg_publication_tables
  where pubname = 'supabase_realtime' and tablename = 'yard_listings'),
  'Yard listings are not in the realtime publication');

select 'yard listing suggested meetup privacy tests passed';
rollback;
