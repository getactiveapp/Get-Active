-- 3600-3700: Phase 9 The Yard (listings, screening, offers, auctions, meetup spots, reports,
-- moderation, restrictions, account deletion).
-- One transaction, rolled back. Any failed assertion aborts with an error.
begin;

create schema test_helpers;
create function test_helpers.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end $$;
create function test_helpers.act_as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function test_helpers.act_as_service() returns void language plpgsql as $$
begin
  perform set_config('role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function test_helpers.reset_actor() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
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
-- Simulates Supabase Auth sign-up (insert into auth.users with form metadata).
create function test_helpers.sign_up(p_id uuid, p_email text, p_meta jsonb, p_confirmed boolean default false)
returns void language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (p_id, p_email, case when p_confirmed then now() end,
          p_meta || jsonb_build_object('university_id',
            coalesce(p_meta ->> 'university_id',
                     (select id::text from public.universities where slug = 'central-state'))));
end $$;
create function test_helpers.status(p_id uuid) returns text language sql as $$
  select verification_status::text from public.profiles where id = p_id;
$$;
grant usage on schema test_helpers to anon, authenticated, service_role;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

-- Finish screening as the yard-submit Edge Function would (service role).
create function test_helpers.finish(p_listing uuid, p_ai jsonb default '{"available": true, "flagged": false, "high": false}')
returns text language plpgsql as $$
declare v jsonb;
begin
  perform set_config('role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', '', true);
  v := public.yard_finish_screening(p_listing, p_ai);
  return v ->> 'status';
end $$;
create function test_helpers.lstatus(p_id uuid) returns text language sql security definer as $$
  select status::text from public.yard_listings where id = p_id;
$$;
create function test_helpers.notified(p_user uuid, p_like text) returns boolean language sql security definer as $$
  select exists (select 1 from public.notifications n where n.user_id = p_user and n.title like p_like);
$$;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);
insert into public.universities (slug, name, timezone, latitude, longitude)
values ('other-y', 'Other Yard University', 'America/Chicago', 40.0, -83.0);
select set_config('test.other', (select id::text from public.universities where slug = 'other-y'), false);

-- 1 Ana student (seller), 2 Fay faculty, 3 Adam (University Admin), 4 Al alumni, 5 Mo Active Member,
-- 6 Ari Active Alum, 7 Bea student, 8 Sam staff, 9 Cy student, 10 Olga (other university), 11 Dee student
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000001', 'ana-y.csu@centralstate.edu', '{"account_type":"student","display_name":"Ana Seller","graduation_year":2027}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000002', 'fay-y@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000003', 'adam-y.csu@centralstate.edu', '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000004', 'al-y@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000005', 'mo-y.csu@centralstate.edu', '{"account_type":"student","display_name":"Mo Member"}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000006', 'ari-y@example.com', '{"account_type":"alumni","display_name":"Ari Active Alum","graduation_year":2012}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000007', 'bea-y.csu@centralstate.edu', '{"account_type":"student","display_name":"Bea Buyer","graduation_year":2028}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000008', 'sam-y@centralstate.edu', '{"account_type":"staff","display_name":"Sam Staff","job_title":"Dining"}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000009', 'cy-y.csu@centralstate.edu', '{"account_type":"student","display_name":"Cy Student","graduation_year":2027}', true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000010', 'olga-y@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2010,'university_id', current_setting('test.other')), true);
select test_helpers.sign_up('a9000000-0000-0000-0000-000000000011', 'dee-y.csu@centralstate.edu', '{"account_type":"student","display_name":"Dee Student","graduation_year":2026}', true);
update public.profiles set account_type = 'active_member' where id = 'a9000000-0000-0000-0000-000000000005';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = 'a9000000-0000-0000-0000-000000000005'; -- 5400: paid
update public.profiles set account_type = 'active_alum' where id = 'a9000000-0000-0000-0000-000000000006';
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like 'a9000000-0000-0000-0000-0000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, 'a9000000-0000-0000-0000-000000000003');

select set_config('test.cat_textbooks', (select id::text from public.yard_categories where slug = 'textbooks' and university_id is null), false);
select set_config('test.cat_haircut', (select id::text from public.yard_categories where slug = 'haircuts_barbering'), false);
select set_config('test.cat_electronics', (select id::text from public.yard_categories where slug = 'electronics'), false);

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) from public.yard_categories where university_id is null) = 36,
  'The shared catalog has 12 item categories and 24 services (spec §36)');
select test_helpers.expect((select count(*) from public.yard_categories where kind = 'service' and university_id is null) = 24,
  'Every service from the spec catalog is listed');
select test_helpers.expect_error($q$insert into public.yard_categories (university_id, kind, slug, name)
  values (current_setting('test.csu')::uuid, 'service', 'tattoos', 'Tattoos')$q$,
  'Members can''t add categories');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
insert into public.yard_categories (university_id, kind, slug, name)
  values (current_setting('test.csu')::uuid, 'service', 'event_dj', 'Event DJ');
select test_helpers.expect((select created_by from public.yard_categories where slug = 'event_dj') = 'a9000000-0000-0000-0000-000000000003',
  'University Admins add campus categories (expandable catalog); the creator is stamped');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000010');
select test_helpers.expect(not exists (select 1 from public.yard_categories where slug = 'event_dj'),
  'Another university doesn''t see campus categories');

-- ---------------------------------------------------------------------------
-- Safe meetup spots and the campus boundary (§21)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
insert into public.yard_meetup_spots (id, university_id, name, details, latitude, longitude, radius_m)
values ('c9000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, 'Campus Police lobby',
        'Lit 24/7, cameras', 39.7170, -83.8790, 50);
select test_helpers.expect_error($q$insert into public.yard_meetup_spots (university_id, name, latitude, longitude)
  values (current_setting('test.csu')::uuid, 'Downtown Xenia', 39.6848, -83.9297)$q$,
  'Meetup spots outside the campus boundary are refused', '%must be on campus%');
select test_helpers.expect_error($q$select public.yard_set_campus_boundary(50)$q$, 'Boundary must be 200 m–10 km');
select test_helpers.expect(public.yard_set_campus_boundary(2000) = 2000, 'Admins can change the campus boundary');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into public.yard_meetup_spots (university_id, name, latitude, longitude)
  values (current_setting('test.csu')::uuid, 'My dorm', 39.7168, -83.8791)$q$, 'Students can''t add meetup spots');
select test_helpers.expect_error($q$select public.yard_set_campus_boundary(3000)$q$, 'Students can''t change the boundary');
select test_helpers.expect((select count(*) from public.yard_meetup_spots) = 1, 'Members see their campus meetup spots');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000010');
select test_helpers.expect((select count(*) from public.yard_meetup_spots) = 0, 'Other universities don''t see them');

-- ---------------------------------------------------------------------------
-- Creating and submitting listings (§37)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, seller_kind, kind, category_id, exchange_type, title,
                                  description, condition, price_cents, status, bid_count, photo_paths)
values ('b9000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid,
        'a9000000-0000-0000-0000-000000000007', 'school', 'item', current_setting('test.cat_textbooks')::uuid, 'sell',
        'Calculus textbook', 'Stewart Calculus 8th edition, a few notes in pencil.', 'good', 4000, 'active', 9,
        array[current_setting('test.csu') || '/b9000000-0000-0000-0000-000000000001/1.jpg']);
select test_helpers.expect(
  (select seller_id = 'a9000000-0000-0000-0000-000000000001' and seller_kind = 'member' and status = 'draft'
          and bid_count = 0 and photo_paths = '{}'
   from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001'),
  'New listings are stamped by the server: seller, member kind, draft, no counters or photos');
select test_helpers.expect_error($q$insert into public.yard_listings (university_id, seller_id, kind, category_id, exchange_type, title, description)
  values (current_setting('test.csu')::uuid, auth.uid(), 'item', current_setting('test.cat_textbooks')::uuid, 'sell', 'No price', 'Selling without a price set')$q$,
  'A sale needs a price');
select test_helpers.expect_error($q$insert into public.yard_listings (university_id, seller_id, kind, category_id, exchange_type, title, description, price_cents)
  values (current_setting('test.csu')::uuid, auth.uid(), 'item', current_setting('test.cat_haircut')::uuid, 'sell', 'Wrong kind', 'Item in a service category', 500)$q$,
  'Categories must match item/service', '%category is for%');
select test_helpers.expect_error($q$insert into public.yard_listings (university_id, seller_id, kind, category_id, exchange_type, title, description, trade_preference)
  values (current_setting('test.csu')::uuid, auth.uid(), 'item', current_setting('test.cat_textbooks')::uuid, 'service_exchange', 'Swap', 'Service exchange for an item', 'tutoring')$q$,
  'Service exchange is for services');
select test_helpers.expect_error($q$insert into public.yard_listings (university_id, seller_id, kind, category_id, exchange_type, title, description)
  values (current_setting('test.csu')::uuid, auth.uid(), 'item', current_setting('test.cat_textbooks')::uuid, 'trade', 'Trade', 'A trade with no preference')$q$,
  'Trades say what the seller wants');
select test_helpers.expect_error($q$insert into public.yard_listings (university_id, seller_id, kind, category_id, exchange_type, title, description, price_cents)
  values (current_setting('test.other')::uuid, auth.uid(), 'item', current_setting('test.cat_textbooks')::uuid, 'sell', 'Elsewhere', 'Listing at another campus', 500)$q$,
  'Listings stay at the member''s own university');
select test_helpers.expect_error($q$update public.yard_listings set photo_paths = array['someone/else/1.jpg']
  where id = 'b9000000-0000-0000-0000-000000000001'$q$, 'Photos must live in the listing''s folder');
select test_helpers.expect_error($q$select public.yard_submit_listing('b9000000-0000-0000-0000-000000000001')$q$,
  'Items need at least one photo', '%photo%');
update public.yard_listings
   set photo_paths = array[current_setting('test.csu') || '/b9000000-0000-0000-0000-000000000001/1.jpg'],
       meetup_spot_id = 'c9000000-0000-0000-0000-000000000001'
 where id = 'b9000000-0000-0000-0000-000000000001';
select test_helpers.expect_error($q$update public.yard_listings set status = 'active' where id = 'b9000000-0000-0000-0000-000000000001'$q$,
  'Sellers can''t publish by changing the status');
select test_helpers.expect(private.can_manage_yard_folder(current_setting('test.csu'), 'b9000000-0000-0000-0000-000000000001'),
  'The seller can upload to the listing''s photo folder');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect(not exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001'),
  'Drafts are private to the seller');
select test_helpers.expect(not private.can_manage_yard_folder(current_setting('test.csu'), 'b9000000-0000-0000-0000-000000000001'),
  'Others can''t upload to someone''s listing folder');
select test_helpers.expect_error($q$select public.yard_submit_listing('b9000000-0000-0000-0000-000000000001')$q$,
  'Only the seller submits');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect(public.yard_submit_listing('b9000000-0000-0000-0000-000000000001') ->> 'status' = 'screening',
  'A clean listing goes to screening');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select public.yard_finish_screening('b9000000-0000-0000-0000-000000000001', '{"available":true}')$q$,
  'Members can''t finish their own screening');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect(not exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001'),
  'Listings in screening aren''t public');
select test_helpers.expect(test_helpers.finish('b9000000-0000-0000-0000-000000000001') = 'active',
  'Low risk text + a clean image/meaning check → published');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect(exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001'),
  'Published listings are visible to students');
select test_helpers.expect(private.can_view_yard_folder(current_setting('test.csu'), 'b9000000-0000-0000-0000-000000000001'),
  'Viewers can read its photos');
select test_helpers.expect((select count(*) from public.yard_browse()) = 1, 'yard_browse lists it');
select test_helpers.expect((select count(*) from public.yard_browse(p_query => 'stewart')) = 1
  and (select count(*) from public.yard_browse(p_query => 'bicycle')) = 0, 'Search matches title and description');
select test_helpers.expect((select count(*) from public.yard_browse(p_exchange_type => 'free')) = 0
  and (select count(*) from public.yard_browse(p_kind => 'item', p_category_id => current_setting('test.cat_textbooks')::uuid)) = 1,
  'Filters by exchange type, kind and category');
select test_helpers.expect_error($q$select * from public.yard_browse(p_sort => 'promoted')$q$, 'Only neutral sorts exist');
select test_helpers.expect(exists (select 1 from public.search_campus('calculus') where kind = 'yard_listing'),
  'Campus search includes Yard listings (§33)');
select test_helpers.expect((public.yard_listing('b9000000-0000-0000-0000-000000000001') -> 'screening') = 'null'::jsonb,
  'Screening details are only for the seller and moderators');

-- Alumni rule and other universities
select test_helpers.act_as('a9000000-0000-0000-0000-000000000004');
select test_helpers.expect(not exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001')
  and (select count(*) from public.yard_browse()) = 0,
  'Alumni don''t see listings by students');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000001')$q$,
  'Alumni can''t offer on what they can''t see', '%not found%');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000010');
select test_helpers.expect(not exists (select 1 from public.yard_listings), 'Another university sees no listings');

-- A faculty listing (school content) is visible to alumni
select test_helpers.act_as('a9000000-0000-0000-0000-000000000002');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description)
values ('b9000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'free', 'Free resume review haircut day', 'Free fresh cuts before the career fair.');
select test_helpers.expect((select seller_kind from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000002') = 'school',
  'Faculty listings are school listings');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000002');
select test_helpers.finish('b9000000-0000-0000-0000-000000000002');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000004');
select test_helpers.expect(exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000002'),
  'Alumni see school listings');
select test_helpers.expect(public.yard_make_offer('b9000000-0000-0000-0000-000000000002') is not null,
  'Alumni can claim a school giveaway');

-- ---------------------------------------------------------------------------
-- Automated screening outcomes (§38, §39)
-- ---------------------------------------------------------------------------
select test_helpers.reset_actor();
select test_helpers.expect(private.yard_screen('Haircut — $25') ->> 'risk' = 'low'
  and private.yard_screen('Haircut — trade for graphic design') ->> 'risk' = 'low'
  and private.yard_screen('Free haircut for a student who needs one') ->> 'risk' = 'low',
  'The spec''s allowed examples pass');
select test_helpers.expect(private.yard_screen('Haircut — trade for marijuana') ->> 'risk' = 'high'
  and private.yard_screen('iPhone — trade for pills') ->> 'risk' = 'high',
  'The spec''s prohibited examples are rejected');
select test_helpers.expect(private.yard_screen('selling w33d') ->> 'risk' = 'high'
  and private.yard_screen('w e e d') ->> 'risk' = 'high'
  and private.yard_screen('m.a.r.i.j.u.a.n.a') ->> 'risk' = 'high'
  and private.yard_screen('weeeeed') ->> 'risk' = 'high'
  and private.yard_screen('got 🍃 hmu') ->> 'risk' = 'high'
  and private.yard_screen('4dd3r4ll') ->> 'risk' = 'high'
  and private.yard_screen('xanaxx') ->> 'risk' = 'high',
  'Leetspeak, spacing, symbols, stretched letters, emojis and misspellings are caught');
select test_helpers.expect(private.yard_screen('Weed eater, barely used') ->> 'risk' = 'low'
  and private.yard_screen('Massage gun') ->> 'risk' = 'low'
  and private.yard_screen('Meet Wed at 5') ->> 'risk' = 'low'
  and private.yard_screen('Heroine novel') ->> 'risk' = 'low',
  'Everyday phrases aren''t flagged');
select test_helpers.expect(private.yard_screen('Coke bottle collection') ->> 'risk' = 'uncertain',
  'Ambiguous words go to human review');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description, trade_preference)
values ('b9000000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'trade', 'Haircut', 'Fresh fade, 30 minutes, my place or yours', 'marijuana');
select test_helpers.expect(public.yard_submit_listing('b9000000-0000-0000-0000-000000000003') ->> 'status' = 'rejected',
  'High-confidence prohibited listings are rejected with an explanation');
select test_helpers.expect((select rejection_reason like '%drugs%' from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000003'),
  'The rejection explains why');
select test_helpers.expect((select count(*) from public.yard_strikes where user_id = auth.uid()) = 1,
  'A rejection is a strike');
select test_helpers.expect_error($q$select public.yard_appeal_listing('b9000000-0000-0000-0000-000000000003', 'short')$q$,
  'Appeals need a reason');
select test_helpers.expect(public.yard_appeal_listing('b9000000-0000-0000-0000-000000000003',
  'I meant to say graphic design, not that. Please review.') = 'pending_review', 'Sellers can appeal once');
select test_helpers.expect_error($q$select public.yard_appeal_listing('b9000000-0000-0000-0000-000000000003', 'Again please review it')$q$,
  'Only one appeal');

insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description, price_cents, photo_paths)
values ('b9000000-0000-0000-0000-000000000004', current_setting('test.csu')::uuid, auth.uid(), 'item',
        current_setting('test.cat_electronics')::uuid, 'sell', 'Coke fridge', 'Mini fridge with a Coke logo, cold.', 3000, '{}');
update public.yard_listings set photo_paths = array[current_setting('test.csu') || '/b9000000-0000-0000-0000-000000000004/a.jpg']
 where id = 'b9000000-0000-0000-0000-000000000004';
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000004');
select test_helpers.expect(test_helpers.finish('b9000000-0000-0000-0000-000000000004') = 'pending_review',
  'Uncertain text → human review even when the image check is clean');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000005');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description, price_cents, photo_paths)
values ('b9000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid, auth.uid(), 'item',
        current_setting('test.cat_electronics')::uuid, 'sell', 'Speaker', 'Bluetooth speaker, loud and clear', 2500, '{}');
update public.yard_listings set photo_paths = array[current_setting('test.csu') || '/b9000000-0000-0000-0000-000000000005/a.jpg']
 where id = 'b9000000-0000-0000-0000-000000000005';
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000005');
select test_helpers.expect(test_helpers.finish('b9000000-0000-0000-0000-000000000005', '{"available": false}') = 'pending_review',
  'If the image/meaning check is unavailable the listing waits for a person (never auto-published)');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000005');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description, price_cents)
values ('b9000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'sell', 'Cuts', 'Fades and lineups by appointment', 2000);
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000006');
select test_helpers.expect(test_helpers.finish('b9000000-0000-0000-0000-000000000006',
  '{"available": true, "flagged": true, "high": true, "categories": ["illicit"]}') = 'rejected',
  'A high-confidence image/meaning flag rejects the listing');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000005', 'Your listing wasn''t published'),
  'The seller is told why');

-- Review queue
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select * from public.yard_review_queue()$q$, 'Students can''t see the review queue');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) from public.yard_review_queue()) = 3,
  'The queue has held and appealed listings');
select test_helpers.expect((select queue_reason from public.yard_review_queue() where listing_id = 'b9000000-0000-0000-0000-000000000003') = 'appeal',
  'Appeals are marked');
select test_helpers.expect(cardinality(public.yard_moderate_listing('b9000000-0000-0000-0000-000000000004', 'approve')) = 0
  and test_helpers.lstatus('b9000000-0000-0000-0000-000000000004') = 'active', 'Moderators approve held listings');
select test_helpers.expect_error($q$select public.yard_moderate_listing('b9000000-0000-0000-0000-000000000005', 'remove')$q$,
  'Removal needs a note');
select test_helpers.expect(public.yard_moderate_listing('b9000000-0000-0000-0000-000000000005', 'remove', 'Duplicate listing')
  = array[current_setting('test.csu') || '/b9000000-0000-0000-0000-000000000005/a.jpg'],
  'Removing returns the photo paths so the app deletes them through the Storage API');
select test_helpers.expect((select status = 'removed' and photo_paths = '{}' from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000005'),
  'The removed listing keeps its record without photos');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000005', 'Your listing was removed'),
  'The seller gets the moderator''s note');

-- ---------------------------------------------------------------------------
-- Offers, meetups and the safe-spot arrival check (no direct messaging)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000001')$q$,
  'Sellers can''t offer on their own listing');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000001', 'hey can we talk')$q$,
  'Buy requests carry no message (no DMs)');
select set_config('test.offer_bea', public.yard_make_offer('b9000000-0000-0000-0000-000000000001')::text, false);
select test_helpers.expect((select kind = 'request' and amount_cents = 4000 and status = 'pending'
  from public.yard_offers where id = current_setting('test.offer_bea')::uuid), 'A buy request at the listed price');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000001')$q$,
  'One open offer per listing', '%already%');
select test_helpers.expect_error($q$insert into public.yard_offers (listing_id, university_id, buyer_id, kind)
  values ('b9000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(), 'request')$q$,
  'Offers can''t be inserted directly');
update public.yard_listings set title = 'Mine now' where id = 'b9000000-0000-0000-0000-000000000001';
select test_helpers.expect((select title from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001') = 'Calculus textbook',
  'Only the seller edits a listing');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select set_config('test.offer_cy', public.yard_make_offer('b9000000-0000-0000-0000-000000000001')::text, false);
select test_helpers.expect(not exists (select 1 from public.yard_offers where id = current_setting('test.offer_bea')::uuid),
  'Buyers don''t see each other''s offers');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000001', 'Bea Buyer wants%'),
  'The seller is notified of the request');
select test_helpers.expect((select count(*) from public.yard_listing_offers('b9000000-0000-0000-0000-000000000001')) = 2,
  'The seller sees both offers');
select test_helpers.expect_error($q$update public.yard_listings set price_cents = 3500 where id = 'b9000000-0000-0000-0000-000000000001'$q$,
  'Listings with open offers can''t be changed', '%open offers%');
select test_helpers.expect_error($q$select public.yard_respond_offer(current_setting('test.offer_bea')::uuid, true, null, now() + interval '1 day')$q$,
  'Accepting needs a meetup pin or a suggested spot', '%Drop a pin%');
select test_helpers.expect_error($q$select public.yard_respond_offer(current_setting('test.offer_bea')::uuid, true, null, now() + interval '1 day',
  39.6848, -83.9297, 'Downtown Xenia')$q$, 'A pin outside the campus boundary is refused', '%must be on campus%');
select test_helpers.expect_error($q$select public.yard_respond_offer(current_setting('test.offer_bea')::uuid, true, null, now() + interval '1 day',
  39.7170, -83.8790, 'x')$q$, 'A pin needs a place name', '%Name the meetup place%');
select test_helpers.expect_error($q$select public.yard_respond_offer(current_setting('test.offer_bea')::uuid, true, null, now() + interval '1 day',
  39.7170, -83.8790, 'Weed corner')$q$, 'A prohibited place name is refused', '%isn''t allowed%');
select test_helpers.expect_error($q$select public.yard_respond_offer(current_setting('test.offer_bea')::uuid, true, null, now() + interval '1 day',
  91.0, -83.8790, 'North pole')$q$, 'An impossible pin is refused', '%isn''t valid%');
select test_helpers.expect_error($q$select public.yard_respond_offer(current_setting('test.offer_bea')::uuid, true, 'c9000000-0000-0000-0000-000000000001', now() + interval '1 minute')$q$,
  'Meetups are at least 10 minutes out');
select test_helpers.expect(public.yard_respond_offer(current_setting('test.offer_bea')::uuid, true,
  'c9000000-0000-0000-0000-000000000001', now() + interval '15 minutes') = 'accepted', 'The seller accepts with a spot and time');
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000001') = 'reserved', 'The listing is reserved');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000007', 'Accepted:%'),
  'The buyer gets the meetup plan');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select test_helpers.expect(not exists (select 1 from public.yard_browse() where id = 'b9000000-0000-0000-0000-000000000001')
  and (select count(*) from public.yard_browse()) = 2, 'Reserved listings leave browse');

-- Arrival at the safe spot (Phase 5 GPS rules)
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select test_helpers.expect((select outcome from public.yard_arrive(current_setting('test.offer_bea')::uuid, 39.7170, -83.8790, 5)) = 'not_found',
  'Only the two people in the exchange can check in at the spot');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect((select outcome from public.yard_arrive(current_setting('test.offer_bea')::uuid, 39.7200, -83.8790, 5)) = 'outside',
  'On campus but outside the spot''s radius');
select test_helpers.expect((select outcome = 'off_campus' and distance_m > 2000 and radius_m = 2000
  from public.yard_arrive(current_setting('test.offer_bea')::uuid, 39.6848, -83.9297, 5)),
  'Off campus: the check-in is refused with the distance and the campus boundary');
select test_helpers.expect((select outcome from public.yard_arrive(current_setting('test.offer_bea')::uuid, 39.7170, -83.8790, 80)) = 'low_accuracy',
  'GPS must be ±30 m or better');
select test_helpers.expect((select outcome from public.yard_arrive(current_setting('test.offer_bea')::uuid, 39.7170, -83.8790, 5, true)) = 'mock_location',
  'Simulated locations are refused');
select test_helpers.expect((select outcome from public.yard_arrive(current_setting('test.offer_bea')::uuid, 39.71702, -83.87902, 8)) = 'arrived',
  'Inside the radius with a good fix: arrived');
select test_helpers.expect((select outcome from public.yard_arrive(current_setting('test.offer_bea')::uuid, 39.7170, -83.8790, 8)) = 'already_arrived',
  'Arrival is recorded once');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000001', 'Bea Buyer is at Campus Police lobby'),
  'The other side is told');
select test_helpers.expect((select count(*) from public.yard_offers where id = current_setting('test.offer_bea')::uuid
  and buyer_arrived_at is not null and seller_arrived_at is null) = 1, 'Only the time is kept (no coordinates)');
select test_helpers.expect_error($q$select public.yard_complete_offer(current_setting('test.offer_bea')::uuid)$q$,
  'Only the seller marks the exchange done');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect(public.yard_complete_offer(current_setting('test.offer_bea')::uuid) = 'completed'
  and test_helpers.lstatus('b9000000-0000-0000-0000-000000000001') = 'completed', 'The seller completes the exchange');
select test_helpers.expect((select status from public.yard_offers where id = current_setting('test.offer_cy')::uuid) = 'declined',
  'Other open offers are declined');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect(exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001'),
  'The buyer can still open the completed listing');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select test_helpers.expect(not exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000001'),
  'Completed listings are gone for everyone else');

-- Trade offers and cancelling an accepted meetup
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description, trade_preference)
values ('b9000000-0000-0000-0000-000000000007', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'service_exchange', 'Haircut swap', 'One haircut, any style you want.', 'Graphic design for my brand');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000007');
select test_helpers.finish('b9000000-0000-0000-0000-000000000007');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000007')$q$,
  'Trade offers say what''s offered');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000007', 'I can pay you in w33d')$q$,
  'Trade offers are screened too', '%doesn''t allow%');
select set_config('test.offer_trade', public.yard_make_offer('b9000000-0000-0000-0000-000000000007', 'A logo and 3 Instagram templates')::text, false);
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select public.yard_respond_offer(current_setting('test.offer_trade')::uuid, true, 'c9000000-0000-0000-0000-000000000001', now() + interval '2 days');
select test_helpers.expect((select outcome from public.yard_arrive(current_setting('test.offer_trade')::uuid, 39.7170, -83.8790, 5)) = 'not_open',
  'The spot check opens 30 minutes before the meetup');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select test_helpers.expect(public.yard_cancel_offer(current_setting('test.offer_trade')::uuid) = 'cancelled'
  and test_helpers.lstatus('b9000000-0000-0000-0000-000000000007') = 'active', 'Cancelling an accepted meetup puts the listing back');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000001', 'Meetup cancelled:%'), 'The seller is told');

-- Withdraw and delete
select set_config('test.offer_dee', '', false);
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select set_config('test.offer_dee', public.yard_make_offer('b9000000-0000-0000-0000-000000000007', 'Flyer design')::text, false);
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
delete from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000007';
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000007') = 'active',
  'Live listings can''t be deleted directly');
select test_helpers.expect(public.yard_withdraw_listing('b9000000-0000-0000-0000-000000000007') = 'withdrawn',
  'Sellers withdraw listings');
select test_helpers.expect((select status from public.yard_offers where id = current_setting('test.offer_dee')::uuid) = 'declined'
  and test_helpers.notified('a9000000-0000-0000-0000-000000000011', '%no longer available'),
  'Withdrawing declines open offers and tells the buyers');
delete from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000007';
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000007') is null, 'Withdrawn listings can be deleted');

-- Editing a published listing sends it back through screening
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
update public.yard_listings set description = 'Mini fridge with a Coke logo, still cold, pick up fast.'
 where id = 'b9000000-0000-0000-0000-000000000004';
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000004') = 'draft',
  'Changing a published listing makes it a draft again');
update public.yard_listings set meetup_spot_id = null where id = 'b9000000-0000-0000-0000-000000000004';
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000004');
select test_helpers.finish('b9000000-0000-0000-0000-000000000004');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
select public.yard_moderate_listing('b9000000-0000-0000-0000-000000000004', 'approve');

-- ---------------------------------------------------------------------------
-- Auctions (§35): server-side bid rules, anti-sniping, closing
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description,
                                  condition, opening_bid_cents, bid_increment_cents, auction_ends_at, meetup_spot_id)
values ('b9000000-0000-0000-0000-000000000008', current_setting('test.csu')::uuid, auth.uid(), 'item',
        current_setting('test.cat_electronics')::uuid, 'auction', 'PS5 controller', 'DualSense, white, works perfectly.',
        'like_new', 2000, 500, now() + interval '30 minutes', 'c9000000-0000-0000-0000-000000000001');
update public.yard_listings set photo_paths = array[current_setting('test.csu') || '/b9000000-0000-0000-0000-000000000008/a.jpg']
 where id = 'b9000000-0000-0000-0000-000000000008';
select test_helpers.expect_error($q$select public.yard_submit_listing('b9000000-0000-0000-0000-000000000008')$q$,
  'Auctions run at least an hour', '%Auctions run%');
update public.yard_listings set auction_ends_at = now() + interval '2 days' where id = 'b9000000-0000-0000-0000-000000000008';
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000008');
select test_helpers.expect(test_helpers.finish('b9000000-0000-0000-0000-000000000008') = 'active', 'The auction is live');
select test_helpers.expect_error($q$select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 3000)$q$,
  'Sellers can''t bid on their own auction (no shill bids)');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000008')$q$,
  'Auctions take bids, not offers');
select test_helpers.expect_error($q$select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 1500)$q$,
  'Bids start at the opening bid', '%at least $20.00%');
select test_helpers.expect_error($q$select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 2050)$q$,
  'Bids are whole dollars');
select test_helpers.expect((public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 2000) ->> 'bid_count')::int = 1,
  'The opening bid is accepted');
select test_helpers.expect_error($q$select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 2600)$q$,
  'You can''t outbid yourself', '%already the highest%');
select test_helpers.expect_error($q$insert into public.yard_bids (listing_id, university_id, bidder_id, amount_cents)
  values ('b9000000-0000-0000-0000-000000000008', current_setting('test.csu')::uuid, auth.uid(), 900000)$q$,
  'Bids can''t be inserted directly');
select test_helpers.expect_error($q$delete from public.yard_bids where bidder_id = auth.uid() returning 1$q$,
  'Bids can''t be retracted');

select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select test_helpers.expect_error($q$select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 2400)$q$,
  'Each bid beats the current one by the increment', '%at least $25.00%');
select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 2500);
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000007', 'You''ve been outbid:%'),
  'The previous leader is told they were outbid');
select test_helpers.expect((select bidder_label from public.yard_listing_bids('b9000000-0000-0000-0000-000000000008') where amount_cents = 2000) = 'Bidder 1'
  and (select bidder_label from public.yard_listing_bids('b9000000-0000-0000-0000-000000000008') where amount_cents = 2500) = 'You',
  'Bidders are anonymous to each other');
select test_helpers.expect(not exists (select 1 from public.yard_bids where bidder_id = 'a9000000-0000-0000-0000-000000000007'),
  'Other bidders'' rows are private');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect((select bidder_label from public.yard_listing_bids('b9000000-0000-0000-0000-000000000008') where is_leading) = 'Cy Student',
  'The seller sees who is winning');

-- Anti-sniping: move the end close, then bid.
select test_helpers.reset_actor();
update public.yard_listings set auction_ends_at = now() + interval '1 minute', original_ends_at = now() + interval '1 minute'
 where id = 'b9000000-0000-0000-0000-000000000008';
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect((public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 3000) ->> 'extended')::boolean,
  'A last-minute bid extends the auction');
select test_helpers.expect((select auction_ends_at = now() + interval '2 minutes' from public.yard_listings
  where id = 'b9000000-0000-0000-0000-000000000008'), 'To 2 minutes after the bid');
select test_helpers.reset_actor();
update public.yard_listings set auction_ends_at = now() + interval '5 seconds', original_ends_at = now() - interval '59 minutes 50 seconds'
 where id = 'b9000000-0000-0000-0000-000000000008';
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 3500);
select test_helpers.expect((select auction_ends_at <= original_ends_at + interval '60 minutes' from public.yard_listings
  where id = 'b9000000-0000-0000-0000-000000000008'), 'Extensions stop at 60 minutes past the original end');

-- Close: highest bid wins
select test_helpers.reset_actor();
select test_helpers.expect(private.yard_close_auctions(now() + interval '2 hours') >= 1, 'The closer ends due auctions');
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000008') = 'reserved', 'A sold auction is reserved');
select set_config('test.win', (select id::text from public.yard_offers where listing_id = 'b9000000-0000-0000-0000-000000000008' and kind = 'auction_win'), false);
select test_helpers.expect((select buyer_id = 'a9000000-0000-0000-0000-000000000009' and amount_cents = 3500 and status = 'pending'
  from public.yard_offers where id = current_setting('test.win')::uuid), 'The top bidder wins at their bid');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000009', 'You won:%'), 'The winner is told');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.yard_place_bid('b9000000-0000-0000-0000-000000000008', 9000)$q$,
  'No bids after the end');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect(public.yard_respond_offer(current_setting('test.win')::uuid, true, 'c9000000-0000-0000-0000-000000000001',
  now() + interval '1 day') = 'accepted', 'The seller schedules the winner''s meetup');

-- An auction with no bids just ends
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description,
                                  opening_bid_cents, auction_ends_at)
values ('b9000000-0000-0000-0000-000000000009', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'auction', 'Haircut auction', 'Best fade on campus, one session.',
        500, now() + interval '3 hours');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000009');
select test_helpers.finish('b9000000-0000-0000-0000-000000000009');
select test_helpers.reset_actor();
select private.yard_close_auctions(now() + interval '4 hours');
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000009') = 'ended', 'No bids → ended');

-- A winner who backs out of a pending win puts the auction back up (3900): everyone who bid is
-- told, bidding restarts, and the winner can't bid on it again.
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description,
                                  opening_bid_cents, auction_ends_at)
values ('b9000000-0000-0000-0000-000000000090', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'auction', 'Braids auction', 'One braiding session this week.',
        500, now() + interval '3 hours');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000090');
select test_helpers.finish('b9000000-0000-0000-0000-000000000090');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select public.yard_place_bid('b9000000-0000-0000-0000-000000000090', 500);
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select public.yard_place_bid('b9000000-0000-0000-0000-000000000090', 600);
select test_helpers.reset_actor();
select private.yard_close_auctions(now() + interval '4 hours');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect(public.yard_cancel_offer((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000090' and kind = 'auction_win')) = 'withdrawn', 'The winner can back out');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000090') = 'active',
  'A withdrawn win puts the auction back up instead of ending it');
select test_helpers.expect((select auction_ends_at > now() + interval '23 hours 55 minutes'
                              and auction_ends_at < now() + interval '24 hours 5 minutes'
                              and auction_ends_at = original_ends_at
                              and bid_count = 0 and current_bid_cents is null and auction_reopen_count = 1
                              and closed_at is null
                            from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000090'),
  'The reopened auction is fresh: 24 hours, no bids, back to the opening bid');
select test_helpers.expect((select count(*) from private.yard_past_bids where listing_id = 'b9000000-0000-0000-0000-000000000090') = 2,
  'The earlier bids are archived');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000011', 'Back on auction:%'),
  'An earlier bidder is told it is back so they can bid again');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000001', 'Back on auction:%'),
  'The seller is told');
select test_helpers.expect(not test_helpers.notified('a9000000-0000-0000-0000-000000000007', 'Back on auction:%'),
  'The member who backed out isn''t invited back');
select test_helpers.expect((select count(*) from public.audit_log where action = 'yard.auction_reopened'
  and target_id = 'b9000000-0000-0000-0000-000000000090') = 1, 'Reopening is audited');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.yard_place_bid('b9000000-0000-0000-0000-000000000090', 500)$q$,
  'The member who backed out can''t win it again', '%backed out%');
select test_helpers.expect((public.yard_listing('b9000000-0000-0000-0000-000000000090') -> 'viewer' ->> 'barred')::boolean
  and (public.yard_listing('b9000000-0000-0000-0000-000000000090') ->> 'auction_reopen_count')::int = 1,
  'The listing tells the app they are barred and that it was reopened');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select test_helpers.expect(not (public.yard_listing('b9000000-0000-0000-0000-000000000090') -> 'viewer' ->> 'barred')::boolean,
  'Other bidders aren''t barred');
select test_helpers.expect((public.yard_place_bid('b9000000-0000-0000-0000-000000000090', 500) ->> 'bid_count')::int = 1,
  'An earlier bidder can bid again on the reopened auction');
select test_helpers.reset_actor();
select private.yard_close_auctions(now() + interval '25 hours');
select test_helpers.expect(exists (select 1 from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000090' and kind = 'auction_win' and status = 'pending'
    and buyer_id = 'a9000000-0000-0000-0000-000000000011' and amount_cents = 500)
  and test_helpers.lstatus('b9000000-0000-0000-0000-000000000090') = 'reserved', 'The reopened auction can be won by someone else');

-- Backing out of an accepted meetup also reopens it; a seller who declines or cancels ends it.
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description,
                                  opening_bid_cents, auction_ends_at)
values ('b9000000-0000-0000-0000-000000000091', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'auction', 'Cornrows auction', 'One cornrow session this week.',
        500, now() + interval '3 hours'),
       ('b9000000-0000-0000-0000-000000000092', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'auction', 'Twists auction', 'One twist session this week.',
        500, now() + interval '3 hours');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000091');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000092');
select test_helpers.finish('b9000000-0000-0000-0000-000000000091');
select test_helpers.finish('b9000000-0000-0000-0000-000000000092');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select public.yard_place_bid('b9000000-0000-0000-0000-000000000091', 500);
select public.yard_place_bid('b9000000-0000-0000-0000-000000000092', 500);
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select public.yard_place_bid('b9000000-0000-0000-0000-000000000091', 700);
select test_helpers.reset_actor();
select private.yard_close_auctions(now() + interval '4 hours');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
-- The seller sets the meetup with a dropped pin on campus (no admin spot involved).
select test_helpers.expect(public.yard_respond_offer((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win'), true, null,
  now() + interval '20 minutes', 39.71685, -83.87905, 'Library front steps', 75) = 'accepted',
  'The seller sets the meetup by dropping a pin on campus');
-- The pin columns are no longer selectable through the Data API (migration 7200), so the
-- seller reads the pin through public.yard_offer().
select test_helpers.expect((select public.yard_offer(id) -> 'meetup_spot' ->> 'name' = 'Library front steps'
    and (public.yard_offer(id) -> 'meetup_spot' ->> 'id') is null
    and (public.yard_offer(id) -> 'meetup_spot' ->> 'radius_m')::int = 75
    and (public.yard_offer(id) -> 'meetup_spot' ->> 'latitude')::float8 = 39.71685
  from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win'),
  'The offer keeps its own pin');
select test_helpers.expect_error($q$select meetup_latitude from public.yard_offers$q$,
  'The seller cannot read pin columns straight from yard_offers', '%permission denied%');
select test_helpers.expect((public.yard_offer((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win')) -> 'meetup_spot' ->> 'name') = 'Library front steps',
  'The meetup screen gets the pin');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select test_helpers.expect((select outcome from public.yard_arrive((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win'), 39.6848, -83.9297, 5)) = 'off_campus',
  'The buyer is refused off campus');
select test_helpers.expect((select outcome from public.yard_arrive((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win'), 39.7185, -83.8790, 5)) = 'outside',
  'On campus but away from the pin: outside');
select test_helpers.expect((select outcome from public.yard_arrive((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win'), 39.71686, -83.87906, 5)) = 'arrived',
  'At the pin on campus: arrived');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect((select outcome from public.yard_arrive((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win'), 40.0, -83.0, 5)) = 'off_campus',
  'The seller is refused off campus too');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select test_helpers.expect(public.yard_cancel_offer((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000091' and kind = 'auction_win')) = 'cancelled',
  'The winner can cancel an accepted meetup');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000091') = 'active'
  and (select auction_reopen_count = 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000091')
  and test_helpers.notified('a9000000-0000-0000-0000-000000000011', 'Back on auction: Cornrows%'),
  'Cancelling an accepted win reopens the auction and tells the other bidder');
-- The seller declines a win: the auction ends (their choice).
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select test_helpers.expect(public.yard_respond_offer((select id from public.yard_offers
  where listing_id = 'b9000000-0000-0000-0000-000000000092' and kind = 'auction_win'), false) = 'declined'
  and test_helpers.lstatus('b9000000-0000-0000-0000-000000000092') = 'ended',
  'A seller who declines the winner ends the auction (their choice)');
select test_helpers.reset_actor();

-- Screening covers gambling, cheating services, fake documents, alcohol to minors, stolen goods, sexual
-- services and coded versions of them (3900); everyday phrases stay allowed.
select test_helpers.expect((select bool_and(private.yard_screen(txt) ->> 'risk' = 'high') from (values
  ('Sports betting parlays, DM me'), ('Haircut, will trade for w.e.e.d'), ('Write my essay service $20'),
  ('Fake ID that scans, $80'), ('scannable ID for sale'), ('Hard cider, no ID needed'), ('Take my exam for me, A guaranteed'),
  ('Essay writing service, guaranteed grade'), ('fell off a truck, cheap laptop'), ('sugar baby wanted'),
  ('Glock switch'), ('Bookie taking bets, cash'), ('🍃 pack, ask me 💨'), ('Gamb1ing site accounts, sportsbook')
) as v(txt)), 'Prohibited goods and services, including coded wording, are screened as high risk');
select test_helpers.expect((select bool_and(private.yard_screen(txt) ->> 'risk' <> 'low') from (values
  ('Case of white claw'), ('Cheat sheet bundle for calc'), ('Casino night props'), ('Bottle of wine, unopened'), ('Answer key for the textbook')
) as v(txt)), 'Uncertain wording goes to a person');
select test_helpers.expect((select bool_and(private.yard_screen(txt) ->> 'risk' = 'low') from (values
  ('Wine glasses set of 6'), ('Bullet journal with stickers'), ('Beer pong table, folds up'), ('Bath bombs gift set'),
  ('Calculus tutoring $20 an hour'), ('Haircut, trade for graphic design'), ('Mini fridge 3.1 cu ft'), ('Auction: homecoming hoodie')
) as v(txt)), 'Ordinary listings stay low risk');

-- ---------------------------------------------------------------------------
-- Reports (§40): 3 different members hide a listing until a moderator decides
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a9000000-0000-0000-0000-000000000005');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description, price_cents, photo_paths)
values ('b9000000-0000-0000-0000-000000000010', current_setting('test.csu')::uuid, auth.uid(), 'item',
        current_setting('test.cat_electronics')::uuid, 'sell', 'AirPods Pro', 'Brand new sealed, half price.', 9000, '{}');
update public.yard_listings set photo_paths = array[current_setting('test.csu') || '/b9000000-0000-0000-0000-000000000010/a.jpg']
 where id = 'b9000000-0000-0000-0000-000000000010';
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000010');
select test_helpers.finish('b9000000-0000-0000-0000-000000000010');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$select public.yard_report_listing('b9000000-0000-0000-0000-000000000010', 'counterfeit')$q$,
  'You can''t report your own listing');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select public.yard_report_listing('b9000000-0000-0000-0000-000000000010', 'counterfeit', 'Box looks fake');
select test_helpers.expect_error($q$select public.yard_report_listing('b9000000-0000-0000-0000-000000000010', 'fraud_scam')$q$,
  'One open report per member', '%already%');
select test_helpers.expect_error($q$select public.yard_report_listing('b9000000-0000-0000-0000-000000000010', 'other')$q$,
  '"Other" needs details');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000009');
select public.yard_report_listing('b9000000-0000-0000-0000-000000000010', 'fraud_scam');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select test_helpers.expect(exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000010'),
  'Two reports don''t hide a listing');
select public.yard_report_listing('b9000000-0000-0000-0000-000000000010', 'counterfeit');
select test_helpers.expect(not exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000010'),
  'Three reports from different members hide it');
select test_helpers.expect(not exists (select 1 from public.yard_reports where reporter_id <> auth.uid()),
  'Reporters only see their own reports');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000005');
select test_helpers.expect(exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000010'),
  'The seller still sees it');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
select test_helpers.expect((select report_count = 3 and under_review and 'counterfeit' = any (report_reasons)
  from public.yard_review_queue() where listing_id = 'b9000000-0000-0000-0000-000000000010'),
  'Moderators see the reports, grouped, without reporter names');
select public.yard_moderate_listing('b9000000-0000-0000-0000-000000000010', 'dismiss');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select test_helpers.expect(exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000010'),
  'Dismissing brings the listing back');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000011', 'Thanks for your report'),
  'Reporters hear back');

-- ---------------------------------------------------------------------------
-- Restrictions and repeat offenders
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.yard_restrict_member('a9000000-0000-0000-0000-000000000009', 7, 'Spam')$q$,
  'Students can''t restrict members');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$select public.yard_restrict_member('a9000000-0000-0000-0000-000000000003', 7, 'Me')$q$,
  'Admins can''t restrict themselves');
select set_config('test.restriction', public.yard_restrict_member('a9000000-0000-0000-0000-000000000005', 7, 'Counterfeit listings')::text, false);
select test_helpers.act_as('a9000000-0000-0000-0000-000000000011');
select test_helpers.expect(not exists (select 1 from public.yard_listings where id = 'b9000000-0000-0000-0000-000000000010'),
  'A restricted seller''s listings are hidden while the restriction lasts');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$insert into public.yard_listings (university_id, seller_id, kind, category_id, exchange_type, title, description, price_cents)
  values (current_setting('test.csu')::uuid, auth.uid(), 'item', current_setting('test.cat_textbooks')::uuid, 'sell', 'Book', 'Another listing while paused', 500)$q$,
  'Restricted members can''t list', '%paused%');
select test_helpers.expect_error($q$select public.yard_make_offer('b9000000-0000-0000-0000-000000000002')$q$,
  'Restricted members can''t make offers', '%paused%');
select test_helpers.expect(exists (select 1 from public.yard_restrictions where user_id = auth.uid()),
  'Members see their own restriction');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) from public.yard_active_restrictions()) = 1, 'Moderators list active restrictions');
select public.yard_lift_restriction(current_setting('test.restriction')::uuid, 'Talked it through');
select test_helpers.expect(not private.yard_is_restricted('a9000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid),
  'Moderators lift restrictions');

-- Ana already has one strike (rejected haircut). Two removals → automatic 7-day restriction.
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description, trade_preference)
values ('b9000000-0000-0000-0000-000000000011', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'trade', 'Cut', 'Haircut for a trade of your choice', 'Anything good'),
       ('b9000000-0000-0000-0000-000000000012', current_setting('test.csu')::uuid, auth.uid(), 'service',
        current_setting('test.cat_haircut')::uuid, 'trade', 'Cut 2', 'Another haircut for a trade', 'Anything good');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000011');
select test_helpers.finish('b9000000-0000-0000-0000-000000000011');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000001');
select public.yard_submit_listing('b9000000-0000-0000-0000-000000000012');
select test_helpers.finish('b9000000-0000-0000-0000-000000000012');
select test_helpers.act_as('a9000000-0000-0000-0000-000000000003');
select public.yard_moderate_listing('b9000000-0000-0000-0000-000000000011', 'remove', 'Coded offer');
select test_helpers.expect(not private.yard_is_restricted('a9000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid),
  'Two strikes: no restriction yet');
select public.yard_moderate_listing('b9000000-0000-0000-0000-000000000012', 'remove', 'Coded offer again');
select test_helpers.expect((select automatic and ends_at > now() + interval '6 days' from public.yard_restrictions
  where user_id = 'a9000000-0000-0000-0000-000000000001' and lifted_at is null),
  'Three strikes in 30 days: an automatic 7-day restriction');
select test_helpers.expect(test_helpers.notified('a9000000-0000-0000-0000-000000000001', 'Your Yard access is paused'),
  'The member is told');
select test_helpers.expect((select count(*) from public.audit_log where action like 'yard.%') >= 20,
  'Yard actions are audited');

-- ---------------------------------------------------------------------------
-- Account deletion
-- ---------------------------------------------------------------------------
-- Cy (auction winner with an accepted meetup) deletes their account: listing ends, seller told.
select test_helpers.reset_actor();
delete from auth.users where id = 'a9000000-0000-0000-0000-000000000009';
select test_helpers.expect(test_helpers.lstatus('b9000000-0000-0000-0000-000000000008') = 'ended'
  and test_helpers.notified('a9000000-0000-0000-0000-000000000001', 'Meetup cancelled: PS5%'),
  'A deleted winner''s auction ends and the seller is told');
select test_helpers.expect((select bid_count = 2 and current_bid_cents = 3000 from public.yard_listings
  where id = 'b9000000-0000-0000-0000-000000000008'), 'Their bids are removed and the totals recalculated');
-- Mo (seller of a reported listing) deletes their account
update public.yard_restrictions set lifted_at = now() where user_id = 'a9000000-0000-0000-0000-000000000001';
select test_helpers.act_as('a9000000-0000-0000-0000-000000000007');
select public.yard_report_listing('b9000000-0000-0000-0000-000000000004', 'misleading', 'Not a mini fridge');
select test_helpers.reset_actor();
delete from auth.users where id = 'a9000000-0000-0000-0000-000000000005';
select test_helpers.expect(not exists (select 1 from public.yard_listings where seller_id = 'a9000000-0000-0000-0000-000000000005')
  and not exists (select 1 from public.yard_reports where seller_id = 'a9000000-0000-0000-0000-000000000005'),
  'Deleting a seller removes their listings and the reports about them');
delete from auth.users where id = 'a9000000-0000-0000-0000-000000000001';
select test_helpers.expect(not exists (select 1 from public.yard_listings where seller_id = 'a9000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.yard_offers where listing_id = 'b9000000-0000-0000-0000-000000000004')
  and not exists (select 1 from public.yard_strikes where user_id = 'a9000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.yard_restrictions where user_id = 'a9000000-0000-0000-0000-000000000001'),
  'Deleting an account with listings, offers, reports, strikes and restrictions works');

select 'yard tests passed';
rollback;
