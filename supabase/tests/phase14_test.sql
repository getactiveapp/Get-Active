-- 5900-6000: Phase 14 testing & optimization (per-query permission and block checks, privilege
-- hardening). One transaction, rolled back. Any failed assertion aborts with an error.
begin;

create schema test_helpers;
create function test_helpers.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end $$;
create function test_helpers.reset_actor() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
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
          p_meta || jsonb_build_object('university_id', (select id::text from public.universities where slug = 'central-state')));
end $$;
grant usage on schema test_helpers to anon, authenticated;
grant execute on all functions in schema test_helpers to anon, authenticated;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);
insert into public.universities (id, name, short_name, slug, timezone, is_active)
values ('94a00000-0000-0000-0000-000000000001', 'Other State University', 'OSU', 'other-state-p14', 'America/New_York', true);

-- 1 Ana, 2 Bea, 3 Cy (students), 4 Al (alumni), 5 Adam (University Admin), 6 Mo (Active Member),
-- 7 Fay (faculty, granted yard.moderate), 8 Una (unverified), 9 Ola (admin at the other school only)
select test_helpers.sign_up('94000000-0000-0000-0000-000000000001', 'ana14.csu@centralstate.edu', '{"account_type":"student","display_name":"Ana Student"}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000002', 'bea14.csu@centralstate.edu', '{"account_type":"student","display_name":"Bea Student"}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000003', 'cy14.csu@centralstate.edu', '{"account_type":"student","display_name":"Cy Student"}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000004', 'al14@alumni.example.com', '{"account_type":"alumni","display_name":"Al Alum","graduation_year":2015}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000005', 'adam14.csu@centralstate.edu', '{"account_type":"student","display_name":"Adam Admin"}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000006', 'mo14.csu@centralstate.edu', '{"account_type":"student","display_name":"Mo Member"}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000007', 'fay14@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000008', 'una14.csu@centralstate.edu', '{"account_type":"student","display_name":"Una Unverified"}');
select test_helpers.sign_up('94000000-0000-0000-0000-000000000009', 'ola14.csu@centralstate.edu', '{"account_type":"student","display_name":"Ola Other"}');
update public.profiles set account_type = 'alumni' where id = '94000000-0000-0000-0000-000000000004';
update public.profiles set account_type = 'active_member' where id = '94000000-0000-0000-0000-000000000006';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
values ('94000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, 'sub_testpaid_p14mo');
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '94000000-0000-0000-0000-0000000000%' and id <> '94000000-0000-0000-0000-000000000008';
update public.profiles set verification_status = 'unverified', verified_at = null
where id = '94000000-0000-0000-0000-000000000008';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000005'),
  ('94a00000-0000-0000-0000-000000000001', '94000000-0000-0000-0000-000000000009');
insert into public.user_permission_grants (user_id, university_id, permission) values
  ('94000000-0000-0000-0000-000000000007', current_setting('test.csu')::uuid, 'yard.moderate');
-- Bea blocked Cy.
insert into public.user_blocks (blocker_id, blocked_id, university_id) values
  ('94000000-0000-0000-0000-000000000002', '94000000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid);

-- ---------------------------------------------------------------------------
-- The per-query helpers give exactly the same answers as the per-row checks
-- ---------------------------------------------------------------------------
do $$
declare v_user uuid; v_perm text; v_uni uuid; v_mismatch int := 0; v_checked int := 0;
begin
  for v_user in select id from public.profiles where id::text like '94000000-%' loop
    perform set_config('request.jwt.claim.sub', v_user::text, true);
    for v_perm in select key from public.permissions loop
      for v_uni in select id from public.universities loop
        v_checked := v_checked + 1;
        if (v_uni = any(private.permission_universities(v_perm))) is distinct from private.has_permission(v_perm, v_uni) then
          v_mismatch := v_mismatch + 1;
          raise warning 'mismatch % % %', v_user, v_perm, v_uni;
        end if;
      end loop;
    end loop;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  perform test_helpers.expect(v_checked > 500 and v_mismatch = 0,
    format('permission_universities matches has_permission for every member, permission and school (%s checks)', v_checked));
end $$;

do $$
declare v_a uuid; v_b uuid; v_mismatch int := 0;
begin
  for v_a in select id from public.profiles where id::text like '94000000-%' loop
    perform set_config('request.jwt.claim.sub', v_a::text, true);
    for v_b in select id from public.profiles where id::text like '94000000-%' loop
      if coalesce(v_b = any(private.blocked_ids()), false) is distinct from private.is_blocked_between(v_a, v_b) then
        v_mismatch := v_mismatch + 1;
      end if;
    end loop;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  perform test_helpers.expect(v_mismatch = 0, 'blocked_ids matches is_blocked_between in both directions');
end $$;

select test_helpers.act_as(null);
select test_helpers.expect(private.permission_universities('posts.view') = '{}' and private.blocked_ids() = '{}',
  'Signed-out callers get no permissions and no block list');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Visibility through the rewritten policies
-- ---------------------------------------------------------------------------
insert into public.posts (id, university_id, author_id, body) values
  ('94b00000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000006', 'Zebra night at the quad'),
  ('94b00000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000003', 'Zebra crossing is fixed'),
  ('94b00000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000006', 'Zebra print sale');
update public.posts set under_review_at = now() where id = '94b00000-0000-0000-0000-000000000003';

select test_helpers.act_as('94000000-0000-0000-0000-000000000002');
select test_helpers.expect((select count(*) from public.posts where id::text like '94b00000-%') = 1,
  'Bea sees the open post but not the post by Cy (blocked) or the one under review');
select test_helpers.expect((select count(*) from public.profiles where id = '94000000-0000-0000-0000-000000000003') = 0,
  'Bea does not see Cy''s profile');
select test_helpers.expect((select count(*) from public.search_campus('zebra') where kind = 'post') = 1,
  'Campus search shows Bea one Zebra post');
select test_helpers.act_as('94000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) from public.posts where id::text like '94b00000-%') = 2,
  'Cy sees his own post and the open post, not the one under review');
select test_helpers.act_as('94000000-0000-0000-0000-000000000005');
select test_helpers.expect((select count(*) from public.posts where id::text like '94b00000-%') = 3,
  'The University Admin (posts.moderate) sees all three posts');
select test_helpers.act_as('94000000-0000-0000-0000-000000000009');
select test_helpers.expect((select count(*) from public.posts where id::text like '94b00000-%') = 2,
  'A Central State student who is an admin at another school does not get moderator access here (no post under review)');
select test_helpers.act_as('94000000-0000-0000-0000-000000000008');
select test_helpers.expect((select count(*) from public.posts where id::text like '94b00000-%') = 0,
  'An unverified account sees none of them');
select test_helpers.reset_actor();

-- Events: a member-hosted event by Cy is hidden from Bea, a university event is not.
insert into public.events (id, university_id, created_by, title, description, category, starts_at, ends_at,
                           location_name, location_address, status, host_kind) values
  ('94e00000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000003',
   'Cy hosts trivia', 'Trivia night in the student lounge.', 'community', now() + interval '1 day', now() + interval '1 day 2 hours', 'Lounge', '1 Main St', 'published', 'member'),
  ('94e00000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000007',
   'Library open house', 'A guided tour of the main library.', 'academics', now() + interval '1 day', now() + interval '1 day 2 hours', 'Library', '2 Main St', 'published', 'university');
select test_helpers.act_as('94000000-0000-0000-0000-000000000002');
select test_helpers.expect((select array_agg(title order by title) from public.events where id::text like '94e00000-%') = '{"Library open house"}',
  'Bea sees the university event but not the member event hosted by Cy');
select test_helpers.act_as('94000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) from public.events where id::text like '94e00000-%') = 2,
  'Ana sees both events');
select test_helpers.act_as('94000000-0000-0000-0000-000000000004');
select test_helpers.expect((select array_agg(title) from public.events where id::text like '94e00000-%') = '{"Library open house"}',
  'Alumni do not see Active Member / member events');
select test_helpers.reset_actor();

-- The Yard: restricted sellers' listings drop out of browse and search; their own still show to them.
insert into public.yard_listings (id, university_id, seller_id, kind, category_id, exchange_type, title, description,
                                  condition, price_cents, status, published_at)
select x.id::uuid, current_setting('test.csu')::uuid, x.seller::uuid, 'item',
       (select id from public.yard_categories where kind = 'item' order by sort_order limit 1), 'sell',
       x.title, 'A sturdy item in good shape.', 'good', 1500, 'active', now()
from (values ('94c00000-0000-0000-0000-000000000001', '94000000-0000-0000-0000-000000000001', 'Quokka lamp'),
             ('94c00000-0000-0000-0000-000000000002', '94000000-0000-0000-0000-000000000003', 'Quokka desk'),
             ('94c00000-0000-0000-0000-000000000003', '94000000-0000-0000-0000-000000000006', 'Quokka chair')) x(id, seller, title);
insert into public.yard_restrictions (university_id, user_id, reason)
values (current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000006', 'Test restriction');

select test_helpers.act_as('94000000-0000-0000-0000-000000000002');
select test_helpers.expect((select array_agg(title order by title) from public.yard_browse('quokka')) = '{"Quokka lamp"}',
  'Yard browse hides the blocked seller and the restricted seller');
select test_helpers.expect((select array_agg(title order by title) from public.yard_listings where id::text like '94c00000-%') = '{"Quokka lamp"}',
  'Yard listings table shows Bea the same single listing');
select test_helpers.expect((select count(*) from public.search_campus('quokka') where kind = 'yard_listing') = 1,
  'Campus search shows Bea the same single listing');
select test_helpers.act_as('94000000-0000-0000-0000-000000000006');
select test_helpers.expect(exists (select 1 from public.yard_listings where id = '94c00000-0000-0000-0000-000000000003'),
  'A restricted seller still sees their own listing');
select test_helpers.act_as('94000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.yard_listings where id::text like '94c00000-%') = 3,
  'A member granted yard.moderate sees all listings');
select test_helpers.reset_actor();


-- ---------------------------------------------------------------------------
-- Check-in geofence edge cases (spec §56 Geofencing: inside, outside, edge, poor GPS)
-- ---------------------------------------------------------------------------
insert into public.events (id, university_id, created_by, title, description, category, starts_at, ends_at,
                           location_name, location_address, status, host_kind) values
  ('94e00000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, '94000000-0000-0000-0000-000000000007',
   'Edge case lecture', 'A lecture to test the check-in edge.', 'academics', now() - interval '5 minutes', now() + interval '2 hours',
   'Hall C', '3 Main St', 'published', 'university');
insert into public.event_geofences (event_id, latitude, longitude, radius_m) values
  ('94e00000-0000-0000-0000-000000000003', 39.7100, -83.8800, 100);
insert into public.event_registrations (event_id, user_id, university_id) values
  ('94e00000-0000-0000-0000-000000000003', '94000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid),
  ('94e00000-0000-0000-0000-000000000003', '94000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid),
  ('94e00000-0000-0000-0000-000000000003', '94000000-0000-0000-0000-000000000004', current_setting('test.csu')::uuid);
create function test_helpers.lat_at(p_m double precision) returns double precision language sql immutable as $$
  select 39.7100 + degrees(p_m / 6371008.8);
$$;

select test_helpers.act_as('94000000-0000-0000-0000-000000000001');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', 'NaN'::float8, -83.88, 5)) = 'invalid_location',
  'A NaN latitude is rejected as an invalid location');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', 39.71, -83.88, -1)) = 'invalid_location',
  'A negative accuracy is rejected as an invalid location');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', 39.71, -83.88, 'NaN'::float8)) = 'low_accuracy',
  'A NaN accuracy is treated as too imprecise');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', 39.71, -83.88, 'Infinity'::float8)) = 'low_accuracy',
  'An infinite accuracy is treated as too imprecise');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', 39.71, -83.88, 30.6)) = 'low_accuracy',
  'Poor GPS (31 m) is not accepted, even at the centre');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', test_helpers.lat_at(100.7), -83.88, 5)) = 'outside_area',
  'Just past the edge (101 m from a 100 m area) is outside');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', test_helpers.lat_at(100.3), -83.88, 30)) = 'verified',
  'Exactly on the edge (100 m) with 30 m accuracy checks in');
select test_helpers.act_as('94000000-0000-0000-0000-000000000002');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', 39.71, -83.88, 5, true)) = 'mock_location',
  'A mocked location is refused');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', null, null, null)) = 'invalid_location',
  'No location (permission denied or GPS off) is refused, not guessed');
select test_helpers.act_as('94000000-0000-0000-0000-000000000004');
select test_helpers.expect((select outcome from public.check_in('94e00000-0000-0000-0000-000000000003', test_helpers.lat_at(10), -83.88, 8)) = 'verified',
  'Alumni registered for a university event check in from inside the area');
select test_helpers.reset_actor();
select test_helpers.expect(
  not exists (select 1 from information_schema.columns
              where (table_schema, table_name) in (('public', 'event_attendance'), ('private', 'check_in_attempts'))
                and column_name ~ '(lat|lon|lng|coord|geo|point)'),
  'Attendance keeps only distance and accuracy: no coordinates are stored');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
select test_helpers.expect(
  (select coalesce(array_agg(table_name::text || ':' || privilege_type::text order by table_name), '{}')
     from information_schema.role_table_grants
    where grantee = 'anon' and table_schema = 'public'
      and table_name not in ('university_email_domains'))
  = '{app_config:SELECT,universities:SELECT,university_email_rules:SELECT}',
  'Signed-out clients can only read the university list and email rules');
select test_helpers.expect(
  not exists (select 1 from information_schema.role_table_grants
              where grantee in ('anon', 'authenticated') and table_schema = 'public'
                and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')),
  'No client role can TRUNCATE, add triggers to or reference app tables');
create table public.p14_future_table (id int);
select test_helpers.expect(
  not has_table_privilege('anon', 'public.p14_future_table', 'SELECT')
  and not has_table_privilege('authenticated', 'public.p14_future_table', 'TRUNCATE'),
  'Tables made by future migrations do not hand anon access by default');
drop table public.p14_future_table;
select test_helpers.expect(
  (select array_agg(p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')) = '{check_signup_email}',
  'Signed-out clients can only call check_signup_email');

-- Regression guard: no SELECT policy checks permissions or blocks once per row again.
select test_helpers.expect(
  not exists (select 1 from pg_policies
              where schemaname = 'public' and cmd = 'SELECT'
                and (qual ~ 'has_permission\([^)]*, ([a-z_]+\.)?university_id\)'
                     or qual ~ 'is_blocked_between\(\( SELECT auth\.uid\(\)')),
  'Row level security policies check permissions and blocks once per query, not once per row');

rollback;
