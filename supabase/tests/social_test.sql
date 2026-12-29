-- 2900-3000: Phase 7 social (feed, Next Door, likes, shares, Friend Finder, reports, blocks).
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
grant usage on schema test_helpers to anon, authenticated;
grant execute on all functions in schema test_helpers to anon, authenticated;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);
insert into public.universities (slug, name, timezone) values ('other-u', 'Other University', 'America/Chicago');
select set_config('test.other', (select id::text from public.universities where slug = 'other-u'), false);

-- 1 Ana student, 2 Fay faculty, 3 Adam (University Admin), 4 Al alumni, 5 Mo Active Member,
-- 6 Ari Active Alum, 7 Bea student, 8 Sam staff, 9 Cy student, 10 Olga (other university)
select test_helpers.sign_up('90000000-0000-0000-0000-000000000001', 'ana9.csu@centralstate.edu', '{"account_type":"student","display_name":"Ana Student","graduation_year":2028}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000002', 'fay9@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000003', 'adam9.csu@centralstate.edu', '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000004', 'al9@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000005', 'mo9.csu@centralstate.edu', '{"account_type":"student","display_name":"Mo Promoter"}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000006', 'ari9@example.com', '{"account_type":"alumni","display_name":"Ari Active Alum","graduation_year":2012}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000007', 'bea9.csu@centralstate.edu', '{"account_type":"student","display_name":"Bea Student","graduation_year":2028}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000008', 'sam9@centralstate.edu', '{"account_type":"staff","display_name":"Sam Staff","job_title":"Dining"}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000009', 'cy9.csu@centralstate.edu', '{"account_type":"student","display_name":"Cy Student","graduation_year":2027}', true);
select test_helpers.sign_up('90000000-0000-0000-0000-000000000010', 'olga9@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2010,'university_id', current_setting('test.other')), true);
update public.profiles set account_type = 'active_member' where id = '90000000-0000-0000-0000-000000000005';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = '90000000-0000-0000-0000-000000000005'; -- 5400: paid
update public.profiles set account_type = 'active_alum' where id = '90000000-0000-0000-0000-000000000006';
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '90000000-0000-0000-0000-0000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, '90000000-0000-0000-0000-000000000003');

-- Interests: Ana, Bea and Cy like music; Ana and Bea like tech; Mo likes music.
insert into public.profile_interests (user_id, interest_key) values
  ('90000000-0000-0000-0000-000000000001', 'music'), ('90000000-0000-0000-0000-000000000001', 'tech'),
  ('90000000-0000-0000-0000-000000000007', 'music'), ('90000000-0000-0000-0000-000000000007', 'tech'),
  ('90000000-0000-0000-0000-000000000009', 'music'), ('90000000-0000-0000-0000-000000000005', 'music'),
  ('90000000-0000-0000-0000-000000000002', 'music'), ('90000000-0000-0000-0000-000000000008', 'music');

-- Events: a school concert (music) and a member party.
insert into public.events (id, university_id, created_by, title, description, category, tags, starts_at, ends_at,
                           location_name, location_address, status, host_kind)
values
  ('9e000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, '90000000-0000-0000-0000-000000000002',
   'Jazz Night', 'Live jazz on the Yard by the fountain.', 'arts', '{music}', now() + interval '2 days', now() + interval '2 days 2 hours',
   'The Yard', '1 Main St', 'published', 'university'),
  ('9e000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, '90000000-0000-0000-0000-000000000005',
   'Mo Party', 'Party at the Student Center ballroom.', 'lifestyle', '{}', now() + interval '3 days', now() + interval '3 days 3 hours',
   'Student Center', '1 Main St', 'published', 'member');
insert into public.event_registrations (event_id, user_id, university_id) values
  ('9e000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid),
  ('9e000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000007', current_setting('test.csu')::uuid);

-- ---------------------------------------------------------------------------
-- Posting rules (posts.create) and Next Door
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into public.posts (university_id, author_id, body) values (current_setting('test.csu')::uuid, auth.uid(), 'Student post')$q$,
  'Students cannot publish posts (spec §16)', '%row-level security%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$insert into public.posts (university_id, author_id, body) values (current_setting('test.csu')::uuid, auth.uid(), 'Alumni post')$q$,
  'Alumni cannot publish posts', '%row-level security%');

select test_helpers.act_as('90000000-0000-0000-0000-000000000002');
insert into public.posts (id, university_id, author_id, body, event_id, like_count, share_count, under_review_at)
values ('9a000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(),
        'Jazz Night is this week, come through!', '9e000000-0000-0000-0000-000000000001', 99, 99, now());
select test_helpers.expect(
  (select like_count = 0 and share_count = 0 and under_review_at is null and audience = 'university'
   from public.posts where id = '9a000000-0000-0000-0000-000000000001'),
  'Counters and review state are set by the server on insert');
insert into public.posts (id, university_id, author_id, body)
values ('9a000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, auth.uid(),
        'Best study spots on campus? Library 2nd floor is quiet.');
select test_helpers.expect_error($q$update public.posts set like_count = 500 where id = '9a000000-0000-0000-0000-000000000001'$q$,
  'Authors cannot change like counts', '%can''t be changed%');

select test_helpers.act_as('90000000-0000-0000-0000-000000000006');
insert into public.posts (id, university_id, author_id, body)
values ('9a000000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, auth.uid(), 'Alumni mixer at homecoming.');

select test_helpers.act_as('90000000-0000-0000-0000-000000000005');
insert into public.posts (id, university_id, author_id, body, event_id)
values ('9a000000-0000-0000-0000-000000000004', current_setting('test.csu')::uuid, auth.uid(),
        'Party Saturday, pull up!', '9e000000-0000-0000-0000-000000000002');
select test_helpers.expect(
  (select audience = 'member' from public.posts where id = '9a000000-0000-0000-0000-000000000004'),
  'Active Member posts are member content');

-- ---------------------------------------------------------------------------
-- Campus feed: audience rule, Next Door visibility, ranking reasons
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select array_agg(post_id order by post_id) from public.campus_feed('latest'))
    = array['9a000000-0000-0000-0000-000000000001', '9a000000-0000-0000-0000-000000000002', '9a000000-0000-0000-0000-000000000003']::uuid[],
  'Alumni feed has only school posts (Faculty, Active Alum), no Active Member posts');
select test_helpers.expect(
  not exists (select 1 from public.posts where id = '9a000000-0000-0000-0000-000000000004'),
  'Alumni cannot read Active Member posts directly');

select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select count(*) from public.campus_feed('latest')) = 4,
  'Students see school and member posts in the feed');
select test_helpers.expect(
  (select post_id from public.campus_feed('for_you') limit 1) = '9a000000-0000-0000-0000-000000000001'
  and (select reason from public.campus_feed('for_you') where post_id = '9a000000-0000-0000-0000-000000000001') = 'You’re going',
  'For you ranks the post about an event Ana is going to first, with the reason');
select test_helpers.expect_error($q$select * from public.campus_feed('next_door')$q$,
  'Next Door is no longer a feed of posts (3200)', '%Unknown feed%');
select test_helpers.expect(
  (select count(*) from public.campus_feed('school')) = 3
  and not exists (select 1 from public.campus_feed('school') where post_id = '9a000000-0000-0000-0000-000000000004'),
  'The School filter excludes Active Member posts');
select test_helpers.expect_error($q$select * from public.campus_feed('following')$q$,
  'There is no following feed', '%Unknown feed%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000010');
select test_helpers.expect((select count(*) from public.campus_feed('latest')) = 0,
  'Members of another university see none of these posts');
select test_helpers.act_as_anon();
select test_helpers.expect_error($q$select * from public.campus_feed()$q$, 'Signed-out visitors have no feed');

-- ---------------------------------------------------------------------------
-- Likes
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
insert into public.post_likes (post_id, user_id) values ('9a000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000009');
select test_helpers.expect(
  (select user_id = '90000000-0000-0000-0000-000000000001' from public.post_likes where post_id = '9a000000-0000-0000-0000-000000000001'),
  'A like is always recorded for the signed-in member');
select test_helpers.expect_error($q$insert into public.post_likes (post_id, user_id) values ('9a000000-0000-0000-0000-000000000001', auth.uid())$q$,
  'One like per member per post', '%duplicate%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000004');
insert into public.post_likes (post_id, user_id) values ('9a000000-0000-0000-0000-000000000001', auth.uid());
select test_helpers.expect_error($q$insert into public.post_likes (post_id, user_id) values ('9a000000-0000-0000-0000-000000000004', auth.uid())$q$,
  'Alumni cannot like Active Member posts they cannot see', '%row-level security%');
select test_helpers.expect(
  (select like_count = 2 from public.posts where id = '9a000000-0000-0000-0000-000000000001'),
  'Like counts are maintained by the database');
select test_helpers.expect(
  (select count(*) from public.post_likes) = 1,
  'Members see only their own likes, not who else liked');
delete from public.post_likes where post_id = '9a000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  (select like_count = 1 from public.posts where id = '9a000000-0000-0000-0000-000000000001'),
  'Unliking lowers the count');
select test_helpers.expect(
  (select array_agg(x) from public.my_post_likes(array['9a000000-0000-0000-0000-000000000001'::uuid]) x) is null,
  'my_post_likes reflects the unlike');
select test_helpers.act_as('90000000-0000-0000-0000-000000000010');
select test_helpers.expect_error($q$insert into public.post_likes (post_id, user_id) values ('9a000000-0000-0000-0000-000000000001', auth.uid())$q$,
  'Members of another university cannot like the post', '%row-level security%');

-- ---------------------------------------------------------------------------
-- Hide
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000009');
insert into public.post_hides (user_id, post_id) values (auth.uid(), '9a000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  not exists (select 1 from public.campus_feed('latest') where post_id = '9a000000-0000-0000-0000-000000000004'),
  'A hidden post leaves that member''s feed');
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  exists (select 1 from public.campus_feed('latest') where post_id = '9a000000-0000-0000-0000-000000000004'),
  'Hiding affects only the member who hid it');

-- ---------------------------------------------------------------------------
-- Friend Finder: opt-in, mutual, groups, privacy
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select * from public.friend_finder_candidates()$q$,
  'Friend Finder needs you to turn it on first', '%Turn on Friend Finder%');
insert into public.friend_finder_settings (user_id, university_id, discoverable, show_shared_events, intro)
values ('90000000-0000-0000-0000-000000000009', current_setting('test.other')::uuid, true, true, '  Bass player  ');
select test_helpers.expect(
  (select user_id = '90000000-0000-0000-0000-000000000001' and university_id = current_setting('test.csu')::uuid
          and intro = 'Bass player' from public.friend_finder_settings),
  'Friend Finder settings always belong to the signed-in member at their university');
select test_helpers.expect(
  (select count(*) from public.friend_finder_candidates()) = 0,
  'Nobody appears until others turn Friend Finder on');

select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
insert into public.friend_finder_settings (user_id, university_id, discoverable, show_shared_events)
values (auth.uid(), current_setting('test.csu')::uuid, true, true);
select test_helpers.act_as('90000000-0000-0000-0000-000000000009');
insert into public.friend_finder_settings (user_id, university_id, discoverable, show_class_year)
values (auth.uid(), current_setting('test.csu')::uuid, true, false);
select test_helpers.act_as('90000000-0000-0000-0000-000000000005');
insert into public.friend_finder_settings (user_id, university_id, discoverable) values (auth.uid(), current_setting('test.csu')::uuid, false);
-- 3400: Adam is a University Admin (and a student account). He can turn it on but is never in a deck
select test_helpers.act_as('90000000-0000-0000-0000-000000000003');
insert into public.friend_finder_settings (user_id, university_id, discoverable) values (auth.uid(), current_setting('test.csu')::uuid, true);
-- 3400: Faculty, Staff and Alumni have no Friend Finder at all
select test_helpers.act_as('90000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$insert into public.friend_finder_settings (user_id, university_id, discoverable) values (auth.uid(), current_setting('test.csu')::uuid, true)$q$,
  'Faculty cannot turn on Friend Finder', '%row-level security%');
select test_helpers.expect_error($q$select * from public.friend_finder_candidates()$q$,
  'Faculty cannot open Discover', '%isn''t available%');
select test_helpers.expect_error($q$select * from public.friend_finder_swipe('90000000-0000-0000-0000-000000000001', 'like')$q$,
  'Faculty cannot like', '%Turn on Friend Finder%');
select test_helpers.expect(not exists (select 1 from public.my_connections()), 'Faculty have no matches');
select test_helpers.expect(not exists (select 1 from public.my_permissions() where permission = 'community.friend_finder'),
  'Faculty no longer have the Friend Finder permission');
select test_helpers.expect_error($q$select public.friend_finder_reset_passes()$q$,
  'Faculty cannot use Friend Finder passes', '%isn''t available%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000008');
select test_helpers.expect_error($q$insert into public.friend_finder_settings (user_id, university_id, discoverable) values (auth.uid(), current_setting('test.csu')::uuid, true)$q$,
  'Staff cannot turn on Friend Finder', '%row-level security%');
select test_helpers.expect_error($q$select * from public.friend_finder_candidates()$q$,
  'Staff cannot open Discover', '%isn''t available%');
-- Even an admin role (which carries every permission) doesn't put them in: the account type decides
select test_helpers.reset_actor();
insert into public.university_admins (university_id, user_id)
values (current_setting('test.csu')::uuid, '90000000-0000-0000-0000-000000000008');
select test_helpers.act_as('90000000-0000-0000-0000-000000000008');
select test_helpers.expect(exists (select 1 from public.my_permissions() where permission = 'community.friend_finder'),
  'A Staff University Admin has the permission through the admin role');
select test_helpers.expect_error($q$insert into public.friend_finder_settings (user_id, university_id, discoverable) values (auth.uid(), current_setting('test.csu')::uuid, true)$q$,
  'An admin role doesn''t let Staff use Friend Finder', '%row-level security%');
select test_helpers.expect_error($q$select * from public.friend_finder_candidates()$q$,
  'An admin role doesn''t let Staff into Discover', '%isn''t available%');
select test_helpers.reset_actor();
delete from public.university_admins where user_id = '90000000-0000-0000-0000-000000000008';
select test_helpers.act_as('90000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$insert into public.friend_finder_settings (user_id, university_id, discoverable) values (auth.uid(), current_setting('test.csu')::uuid, true)$q$,
  'Alumni do not have Friend Finder', '%row-level security%');
select test_helpers.expect_error($q$select * from public.friend_finder_candidates()$q$,
  'Alumni cannot open Discover', '%isn''t available%');

select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select array_agg(user_id order by user_id) from public.friend_finder_candidates())
    = array['90000000-0000-0000-0000-000000000007', '90000000-0000-0000-0000-000000000009']::uuid[],
  'Discover shows opted-in, verified students only (not Mo who is off, not Faculty or Staff)');
select test_helpers.expect(
  (select user_id = '90000000-0000-0000-0000-000000000007' and shared_interests = array['Music', 'Tech & Coding']
          and shared_events = array['Jazz Night'] and same_class_year and class_year = 2028
          and verified and remaining = 2 and university_name = 'Central State University'
   from public.friend_finder_candidates() limit 1),
  'Best card first: shared interests, an event both are going to, same class year, verified, count of new');
select test_helpers.expect(
  (select class_year is null and shared_events = '{}' from public.friend_finder_candidates()
   where user_id = '90000000-0000-0000-0000-000000000009'),
  'Members who hide their class year or events don''t share them');

-- Swipes: likes are private until mutual; passes are remembered
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select * from public.friend_finder_swipe('90000000-0000-0000-0000-000000000005', 'like')$q$,
  'Cannot like someone who has Friend Finder off', '%isn''t available%');
select test_helpers.expect_error($q$select * from public.friend_finder_swipe('90000000-0000-0000-0000-000000000002', 'like')$q$,
  'Students cannot like Faculty', '%isn''t available%');
select test_helpers.expect_error($q$select * from public.friend_finder_swipe('90000000-0000-0000-0000-000000000003', 'like')$q$,
  'University Admins can''t be liked (they are never in a deck)', '%isn''t available%');
select test_helpers.expect_error($q$insert into public.friend_finder_swipes (swiper_id, target_id, university_id, action) values (auth.uid(), '90000000-0000-0000-0000-000000000009', current_setting('test.csu')::uuid, 'like')$q$,
  'Swipes only go through friend_finder_swipe', '%permission denied%');
select test_helpers.expect((select result from public.friend_finder_swipe('90000000-0000-0000-0000-000000000009', 'pass')) = 'passed',
  'Ana passes on Cy');
select test_helpers.expect(
  (select array_agg(user_id) from public.friend_finder_candidates(1)) = array['90000000-0000-0000-0000-000000000007']::uuid[]
  and (select array_agg(user_id order by user_id) from public.friend_finder_candidates())
    = array['90000000-0000-0000-0000-000000000007','90000000-0000-0000-0000-000000000009']::uuid[]
  and (select bool_and(remaining = 1) from public.friend_finder_candidates()),
  'Unseen profiles come first, passed profiles recycle, and the new count drops');
select test_helpers.expect(
  (select result from public.friend_finder_swipe('90000000-0000-0000-0000-000000000009', 'pass')) = 'passed',
  'A previously passed member can be passed again');
select test_helpers.expect(
  (select count(*) = 1 and min(pass_count) = 2 from public.friend_finder_swipes
   where swiper_id = '90000000-0000-0000-0000-000000000001'
     and target_id = '90000000-0000-0000-0000-000000000009' and action = 'pass'),
  'Repeated passes are remembered without duplicating swipes');
select test_helpers.expect((select result from public.friend_finder_swipe('90000000-0000-0000-0000-000000000007', 'like')) = 'liked',
  'Ana likes Bea');
select test_helpers.reset_actor();
select test_helpers.expect(
  not exists (select 1 from public.friend_connections)
  and not exists (select 1 from public.notifications where category = 'friend_finder'),
  'A one-sided like creates nothing and tells nobody');
select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  not exists (select 1 from public.friend_finder_swipes where swiper_id = '90000000-0000-0000-0000-000000000001'),
  'Members cannot see who liked them');
select test_helpers.expect_error($q$insert into public.friend_connections (university_id, requester_id, addressee_id) values (current_setting('test.csu')::uuid, auth.uid(), '90000000-0000-0000-0000-000000000009')$q$,
  'Connections can only be made by a mutual like', '%permission denied%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select * from public.friend_finder_swipe('90000000-0000-0000-0000-000000000007', 'like')$q$,
  'An existing like cannot be sent again', '%already answered%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  (select result = 'matched' and connection_id is not null
   from public.friend_finder_swipe('90000000-0000-0000-0000-000000000001', 'like')),
  'Bea likes Ana back: it''s a match');
select test_helpers.expect(
  (select status = 'accepted' from public.friend_connections),
  'The match is a private, accepted connection');
select test_helpers.expect(
  exists (select 1 from public.my_connections() where user_id = '90000000-0000-0000-0000-000000000001'),
  'my_connections lists the match');
select test_helpers.reset_actor();
select test_helpers.expect(
  exists (select 1 from public.notifications where user_id = '90000000-0000-0000-0000-000000000001'
          and category = 'friend_finder' and data ->> 'route' = '/friend-finder'),
  'Ana is told about the match');
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select array_agg(user_id) from public.friend_finder_candidates()) = array['90000000-0000-0000-0000-000000000009']::uuid[]
  and (select bool_and(remaining = 0) from public.friend_finder_candidates()),
  'Matches leave Discover');
select test_helpers.expect(public.friend_finder_reset_passes() = 1, 'Ana clears her passes');
select test_helpers.expect(
  (select array_agg(user_id) from public.friend_finder_candidates()) = array['90000000-0000-0000-0000-000000000009']::uuid[],
  'Ana can see the people she passed on again');

-- Daily like cap (50)
select test_helpers.reset_actor();
select test_helpers.sign_up(('91000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'bulk' || g || '.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Bulk Student"}', true) from generate_series(1, 50) g;
insert into public.friend_finder_swipes (swiper_id, target_id, university_id, action)
select '90000000-0000-0000-0000-000000000009', ('91000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid,
       current_setting('test.csu')::uuid, 'like'
from generate_series(1, 50) g;
select test_helpers.act_as('90000000-0000-0000-0000-000000000009');
select test_helpers.expect_error($q$select * from public.friend_finder_swipe('90000000-0000-0000-0000-000000000001', 'like')$q$,
  'Likes are capped at 50 a day', '%up to 50%');
select test_helpers.expect((select result from public.friend_finder_swipe('90000000-0000-0000-0000-000000000001', 'pass')) = 'passed',
  'Passing still works at the cap');
select test_helpers.reset_actor();
delete from auth.users where id::text like '91000000-%';

-- Invite a match to an event
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(public.invite_to_event('9e000000-0000-0000-0000-000000000001', array['90000000-0000-0000-0000-000000000007'::uuid]) = 1,
  'Ana invites her match Bea to Jazz Night');
select test_helpers.expect(public.invite_to_event('9e000000-0000-0000-0000-000000000001', array['90000000-0000-0000-0000-000000000007'::uuid]) = 0,
  'The same invite twice is ignored');
select test_helpers.expect_error($q$select public.invite_to_event('9e000000-0000-0000-0000-000000000001', array['90000000-0000-0000-0000-000000000009'::uuid])$q$,
  'Only matches can be invited', '%only invite your Friend Finder matches%');
select test_helpers.reset_actor();
select test_helpers.expect(
  exists (select 1 from public.notifications where user_id = '90000000-0000-0000-0000-000000000007'
          and data ->> 'route' = '/events/9e000000-0000-0000-0000-000000000001'),
  'Bea''s invite notification opens the event');
delete from public.notifications;


-- ---------------------------------------------------------------------------
-- Sharing
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(public.share_post('9a000000-0000-0000-0000-000000000001') = 1,
  'Sharing outside the app is counted');
select test_helpers.expect(
  public.share_post('9a000000-0000-0000-0000-000000000001', array['90000000-0000-0000-0000-000000000007'::uuid]) = 1,
  'Ana shares a post with her connection Bea');
select test_helpers.expect(
  public.share_post('9a000000-0000-0000-0000-000000000001', array['90000000-0000-0000-0000-000000000007'::uuid]) = 0,
  'Sharing the same post with the same person twice is ignored');
select test_helpers.expect_error($q$select public.share_post('9a000000-0000-0000-0000-000000000001', array['90000000-0000-0000-0000-000000000009'::uuid])$q$,
  'Cannot share with someone who isn''t a connection', '%only share with your Friend Finder connections%');
select test_helpers.expect(
  (select share_count = 2 from public.posts where id = '9a000000-0000-0000-0000-000000000001'),
  'Share count is maintained by the database');
select test_helpers.expect_error($q$insert into public.post_shares (post_id, university_id, sharer_id, channel) values ('9a000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(), 'external')$q$,
  'Shares are only recorded through share_post', '%permission denied%');
select test_helpers.reset_actor();
select test_helpers.expect(
  exists (select 1 from public.notifications where user_id = '90000000-0000-0000-0000-000000000007'
          and category = 'shared_posts' and data ->> 'route' = '/posts/9a000000-0000-0000-0000-000000000001'),
  'The recipient gets a Shared posts notification that opens the post');
-- Notification preference respected
insert into public.notification_preferences (user_id, category, in_app_enabled)
values ('90000000-0000-0000-0000-000000000007', 'shared_posts', false);
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select public.share_post('9a000000-0000-0000-0000-000000000002', array['90000000-0000-0000-0000-000000000007'::uuid]);
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) from public.notifications where user_id = '90000000-0000-0000-0000-000000000007' and category = 'shared_posts') = 1,
  'Members who turned off Shared posts aren''t notified');
select test_helpers.act_as('90000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$select public.share_post('9a000000-0000-0000-0000-000000000004')$q$,
  'Alumni cannot share posts they cannot see', '%can''t share%');

-- ---------------------------------------------------------------------------
-- Blocking
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
insert into public.user_blocks (blocker_id, blocked_id, university_id)
values ('90000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000005', current_setting('test.other')::uuid);
select test_helpers.expect(
  (select blocker_id = '90000000-0000-0000-0000-000000000007' and university_id = current_setting('test.csu')::uuid
   from public.user_blocks),
  'Blocks are always made by the signed-in member at their university');
select test_helpers.expect(
  not exists (select 1 from public.posts where author_id = '90000000-0000-0000-0000-000000000005'),
  'A blocked member''s posts disappear for the blocker');
select test_helpers.act_as('90000000-0000-0000-0000-000000000005');
insert into public.user_blocks (blocker_id, blocked_id, university_id)
values (auth.uid(), '90000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid);
select test_helpers.act_as('90000000-0000-0000-0000-000000000002');
select test_helpers.expect(
  not exists (select 1 from public.posts where author_id = '90000000-0000-0000-0000-000000000005')
  and not exists (select 1 from public.campus_feed('latest') f join public.posts x on x.id = f.post_id
                  where x.author_id = '90000000-0000-0000-0000-000000000005'),
  'Blocks work both ways: the blocked member no longer sees the blocker''s posts');
select test_helpers.expect(
  not exists (select 1 from public.user_blocks),
  'Blocked members can''t see that they were blocked');
select test_helpers.act_as('90000000-0000-0000-0000-000000000005');
delete from public.user_blocks where blocked_id = '90000000-0000-0000-0000-000000000002';
select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$insert into public.user_blocks (blocker_id, blocked_id, university_id) values (auth.uid(), '90000000-0000-0000-0000-000000000010', current_setting('test.csu')::uuid)$q$,
  'Cannot block someone at another university', '%isn''t at your university%');
select test_helpers.expect_error($q$insert into public.user_blocks (blocker_id, blocked_id, university_id) values (auth.uid(), auth.uid(), current_setting('test.csu')::uuid)$q$,
  'Cannot block yourself');
-- Blocking a connection ends it and stops sharing
insert into public.user_blocks (blocker_id, blocked_id, university_id)
values (auth.uid(), '90000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid);
select test_helpers.expect(
  not exists (select 1 from public.friend_connections
              where '90000000-0000-0000-0000-000000000007' in (requester_id, addressee_id)),
  'Blocking ends the Friend Finder connection');
select test_helpers.expect(
  (select array_agg(display_name order by display_name) from public.my_blocked_members()) = array['Ana Student', 'Mo Promoter'],
  'Members see who they blocked');
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  not exists (select 1 from public.friend_finder_candidates() where user_id = '90000000-0000-0000-0000-000000000007'),
  'Blocked members don''t appear in Friend Finder');
select test_helpers.expect_error($q$select * from public.friend_finder_swipe('90000000-0000-0000-0000-000000000007', 'like')$q$,
  'Blocked members cannot be liked', '%isn''t available%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
delete from public.user_blocks where blocked_id = '90000000-0000-0000-0000-000000000005';
select test_helpers.expect(
  exists (select 1 from public.posts where author_id = '90000000-0000-0000-0000-000000000005'),
  'Unblocking restores the posts');

-- ---------------------------------------------------------------------------
-- Reports, review and moderation
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$select public.report_content('spam', p_post_id => '9a000000-0000-0000-0000-000000000004')$q$,
  'Members cannot report their own post', '%own post%');
select test_helpers.expect_error($q$select public.report_content('other', p_post_id => '9a000000-0000-0000-0000-000000000001')$q$,
  '"Other" needs details', '%what''s wrong%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select public.report_content('spam', p_post_id => '9a000000-0000-0000-0000-000000000004', p_details => 'Same ad every day');
select test_helpers.expect_error($q$select public.report_content('spam', p_post_id => '9a000000-0000-0000-0000-000000000004')$q$,
  'One open report per member per post', '%already reported%');
select test_helpers.expect(
  (select count(*) = 1 and bool_and(reporter_id = auth.uid()) from public.content_reports),
  'Reporters see their own reports');
select test_helpers.act_as('90000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$select public.report_content('spam', p_post_id => '9a000000-0000-0000-0000-000000000004')$q$,
  'Cannot report a post you cannot see', '%not found%');
select test_helpers.expect(not exists (select 1 from public.content_reports),
  'Members cannot see other members'' reports');
select test_helpers.expect_error($q$select * from public.list_open_reports()$q$,
  'Only moderators see the report queue', '%Only moderators%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
select public.report_content('spam', p_post_id => '9a000000-0000-0000-0000-000000000004');
select test_helpers.act_as('90000000-0000-0000-0000-000000000002');
select public.report_content('harassment', p_post_id => '9a000000-0000-0000-0000-000000000004');
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  not exists (select 1 from public.posts where id = '9a000000-0000-0000-0000-000000000004'),
  'Three reports put the post under review (hidden from members)');
select test_helpers.act_as('90000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  (select under_review_at is not null from public.posts where id = '9a000000-0000-0000-0000-000000000004'),
  'The author still sees the post under review');
select test_helpers.act_as('90000000-0000-0000-0000-000000000003');
select test_helpers.expect(
  (select report_count = 3 and post_under_review and reasons @> array['spam', 'harassment']::public.report_reason[]
   from public.list_open_reports() where post_id = '9a000000-0000-0000-0000-000000000004'),
  'The admin queue groups reports by post, without reporter names');
select test_helpers.expect_error($q$select public.resolve_report((select id from public.content_reports limit 1), 'remove_post')$q$,
  'Removing a post needs a note', '%Add a note%');
select test_helpers.expect(
  public.resolve_report((select id from public.content_reports where post_id = '9a000000-0000-0000-0000-000000000004' limit 1), 'dismiss') = 3,
  'Dismissing closes every open report on the post');
select test_helpers.expect(
  (select under_review_at is null from public.posts where id = '9a000000-0000-0000-0000-000000000004'),
  'A dismissed post is visible again');
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select public.report_content('violence', p_post_id => '9a000000-0000-0000-0000-000000000004', p_details => 'Threat in the post');
select test_helpers.act_as('90000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select public.resolve_report((select id from public.content_reports where status = 'open' limit 1), 'dismiss')$q$,
  'Faculty without moderation rights cannot review reports', '%Only moderators%');
select test_helpers.act_as('90000000-0000-0000-0000-000000000003');
select test_helpers.expect(
  public.resolve_report((select id from public.content_reports where status = 'open' limit 1), 'remove_post', 'Threats aren''t allowed.') = 1,
  'The University Admin removes the post');
select test_helpers.reset_actor();
select test_helpers.expect(
  not exists (select 1 from public.posts where id = '9a000000-0000-0000-0000-000000000004')
  and exists (select 1 from public.audit_log where action = 'report.remove_post')
  and exists (select 1 from public.audit_log where action = 'post.deleted' and target_id = '9a000000-0000-0000-0000-000000000004')
  and exists (select 1 from public.notifications where user_id = '90000000-0000-0000-0000-000000000005' and title = 'Your post was removed')
  and exists (select 1 from public.notifications where user_id = '90000000-0000-0000-0000-000000000001' and title = 'Thanks for your report'),
  'Removal is audited; the author and the reporter are told');

-- Member reports
select test_helpers.act_as('90000000-0000-0000-0000-000000000009');
select test_helpers.expect_error($q$select public.report_content('harassment', p_user_id => auth.uid())$q$, 'Cannot report yourself', '%yourself%');
select test_helpers.expect_error($q$select public.report_content('harassment', p_user_id => '90000000-0000-0000-0000-000000000010')$q$,
  'Cannot report members of another university', '%not found%');
select public.report_content('impersonation', p_user_id => '90000000-0000-0000-0000-000000000005', p_details => 'Pretends to be staff');
select test_helpers.act_as('90000000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$select public.resolve_report((select id from public.content_reports where status = 'open' limit 1), 'remove_post', 'x')$q$,
  'Member reports cannot remove a post', '%Only post reports%');
select test_helpers.expect(
  public.resolve_report((select id from public.content_reports where status = 'open' limit 1), 'resolve', 'Warned the member.') = 1,
  'The admin resolves a member report with a note');

-- Author deletes a reported post: its open reports close
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select public.report_content('misinformation', p_post_id => '9a000000-0000-0000-0000-000000000003');
select test_helpers.act_as('90000000-0000-0000-0000-000000000006');
delete from public.posts where id = '9a000000-0000-0000-0000-000000000003';
select test_helpers.reset_actor();
select test_helpers.expect(
  not exists (select 1 from public.content_reports where status = 'open'),
  'Deleting a reported post closes its reports');

-- ---------------------------------------------------------------------------
-- Search includes posts with the same visibility
-- ---------------------------------------------------------------------------
select test_helpers.act_as('90000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  exists (select 1 from public.search_campus('study spots') where kind = 'post' and id = '9a000000-0000-0000-0000-000000000002'),
  'Campus search finds posts');
select test_helpers.act_as('90000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  exists (select 1 from public.search_campus('study spots') where kind = 'post')
  and not exists (select 1 from public.search_campus('Party Saturday') where kind = 'post'),
  'Alumni search finds school posts but not Active Member posts');

-- Rate limit: 120 likes an hour
select test_helpers.reset_actor();
insert into public.posts (id, university_id, author_id, body)
select ('9b000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, current_setting('test.csu')::uuid,
       '90000000-0000-0000-0000-000000000002', 'Bulk ' || g
from generate_series(1, 121) g;
insert into public.post_likes (post_id, user_id)
select ('9b000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, '90000000-0000-0000-0000-000000000009'
from generate_series(1, 120) g;
select test_helpers.act_as('90000000-0000-0000-0000-000000000009');
select test_helpers.expect_error($q$insert into public.post_likes (post_id, user_id) values ('9b000000-0000-0000-0000-000000000121', auth.uid())$q$,
  'Likes are rate limited (120 an hour)', '%too fast%');

-- Account deletion cascades social data
select test_helpers.reset_actor();
delete from auth.users where id = '90000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  not exists (select 1 from public.friend_finder_settings where user_id = '90000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.post_likes where user_id = '90000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.post_shares where sharer_id = '90000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.user_blocks where blocked_id = '90000000-0000-0000-0000-000000000001'),
  'Deleting an account removes its Friend Finder settings, likes, shares and blocks');

-- Account deletion when the member's posts have open reports (3100)
insert into public.posts (id, university_id, author_id, body)
values ('9a000000-0000-0000-0000-000000000009', current_setting('test.csu')::uuid,
        '90000000-0000-0000-0000-000000000002', 'Faculty post that gets reported');
select test_helpers.act_as('90000000-0000-0000-0000-000000000007');
select public.report_content('spam', p_post_id => '9a000000-0000-0000-0000-000000000009');
select test_helpers.reset_actor();
delete from auth.users where id = '90000000-0000-0000-0000-000000000002';
select test_helpers.expect(
  not exists (select 1 from public.posts where id = '9a000000-0000-0000-0000-000000000009')
  and not exists (select 1 from public.content_reports where reported_user_id = '90000000-0000-0000-0000-000000000002'),
  'Deleting an account whose posts were reported works and removes those reports');

select 'social tests passed';
rollback;
