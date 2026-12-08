-- 3200: Next Door (nearby universities, shared and external events, event likes) and 3300 profile fields.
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

-- Campuses: CSU (coordinates + Wilberforce from 3200), a Get Active neighbor 3 miles away,
-- a Get Active university ~190 miles away.
insert into public.universities (slug, name, timezone, latitude, longitude) values
  ('near-u', 'Near University', 'America/New_York', 39.750000, -83.850000),
  ('far-u', 'Far University', 'America/New_York', 41.500000, -81.700000);
select set_config('test.near', (select id::text from public.universities where slug = 'near-u'), false);
select set_config('test.far', (select id::text from public.universities where slug = 'far-u'), false);

-- 1 Ana student, 2 Fay faculty, 3 Adam (CSU University Admin), 4 Al alumni,
-- 5 Nia faculty at Near, 6 Fred faculty at Far, 7 Noah student at Near
select test_helpers.sign_up('92000000-0000-0000-0000-000000000001', 'ana92.csu@centralstate.edu', '{"account_type":"student","display_name":"Ana Student"}', true);
select test_helpers.sign_up('92000000-0000-0000-0000-000000000002', 'fay92@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('92000000-0000-0000-0000-000000000003', 'adam92.csu@centralstate.edu', '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('92000000-0000-0000-0000-000000000004', 'al92@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('92000000-0000-0000-0000-000000000005', 'nia92@example.com',
  jsonb_build_object('account_type','alumni','display_name','Nia Near','graduation_year',2000,'university_id', current_setting('test.near')), true);
select test_helpers.sign_up('92000000-0000-0000-0000-000000000006', 'fred92@example.com',
  jsonb_build_object('account_type','alumni','display_name','Fred Far','graduation_year',2000,'university_id', current_setting('test.far')), true);
select test_helpers.sign_up('92000000-0000-0000-0000-000000000007', 'noah92@example.com',
  jsonb_build_object('account_type','alumni','display_name','Noah Near','graduation_year',2000,'university_id', current_setting('test.near')), true);
-- Other campuses have no email rules in tests: sign up, then set the account types directly.
update public.profiles set account_type = 'faculty', job_title = 'Dean'
where id in ('92000000-0000-0000-0000-000000000005', '92000000-0000-0000-0000-000000000006');
update public.profiles set account_type = 'student' where id = '92000000-0000-0000-0000-000000000007';
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '92000000-0000-0000-0000-0000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, '92000000-0000-0000-0000-000000000003');

select test_helpers.expect(private.distance_miles(39.716727, -83.879095, 39.7075, -83.88056) = 0.6,
  'Distance between the two Wilberforce campuses is 0.6 miles');
select test_helpers.expect(
  exists (select 1 from public.nearby_universities where name = 'Wilberforce University'
          and university_id = current_setting('test.csu')::uuid),
  'Wilberforce University is seeded as a neighbor of Central State');

-- ---------------------------------------------------------------------------
-- Managing nearby universities and external listings (University Admins only)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('92000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into public.nearby_universities (university_id, name, latitude, longitude) values (current_setting('test.csu')::uuid, 'Fake U', 1, 1)$q$,
  'Students cannot add nearby universities', '%row-level security%');
select test_helpers.expect_error($q$insert into public.external_events (university_id, nearby_university_id, title, starts_at, ends_at, location_name, source_url) select current_setting('test.csu')::uuid, id, 'Student listing', now() + interval '1 day', now() + interval '1 day 2 hours', 'Gym', 'https://example.com' from public.nearby_universities limit 1$q$,
  'Students cannot post external listings', '%row-level security%');
select test_helpers.act_as('92000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$insert into public.nearby_universities (university_id, name, latitude, longitude) values (current_setting('test.csu')::uuid, 'Fake U', 1, 1)$q$,
  'Faculty cannot add nearby universities', '%row-level security%');

select test_helpers.act_as('92000000-0000-0000-0000-000000000003');
insert into public.nearby_universities (id, university_id, name, city, state, latitude, longitude, linked_university_id) values
  ('9d000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, '  Near University ', 'Xenia', 'OH', 39.75, -83.85, current_setting('test.near')::uuid),
  ('9d000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, 'Far University', 'Cleveland', 'OH', 41.5, -81.7, current_setting('test.far')::uuid);
select test_helpers.expect(
  (select name = 'Near University' and created_by = auth.uid() from public.nearby_universities where id = '9d000000-0000-0000-0000-000000000001'),
  'An admin adds a nearby Get Active university (trimmed, creator recorded)');
select test_helpers.expect_error($q$insert into public.nearby_universities (university_id, name, latitude, longitude) values (current_setting('test.csu')::uuid, 'near university', 39, -83)$q$,
  'Nearby school names are unique per university', '%duplicate%');
select test_helpers.expect_error($q$insert into public.nearby_universities (university_id, name, latitude, longitude, website_url) values (current_setting('test.csu')::uuid, 'Plain U', 39, -83, 'http://plain.edu')$q$,
  'Websites must be https', '%check%');
select test_helpers.expect_error($q$insert into public.nearby_universities (university_id, name, latitude, longitude) values (current_setting('test.near')::uuid, 'Sneaky', 39, -83)$q$,
  'Admins manage only their own university''s list', '%row-level security%');

insert into public.external_events (id, university_id, nearby_university_id, title, description, host_name, starts_at, ends_at,
                                    location_name, tags, source_url)
select '9f000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, n.id, 'Wilberforce Jazz Night',
       'Smooth jazz in the Cultural Center.', 'Wilberforce Music Department', now() + interval '3 days',
       now() + interval '3 days 3 hours', 'Cultural Center', array[' Jazz ', 'Music', 'Jazz'], 'https://www.wilberforce.edu/events'
from public.nearby_universities n where n.name = 'Wilberforce University';
select test_helpers.expect(
  (select tags = array['Jazz', 'Music'] and created_by = auth.uid() from public.external_events),
  'An admin posts an external listing (tags cleaned, creator recorded)');
select test_helpers.expect_error($q$insert into public.external_events (university_id, nearby_university_id, title, starts_at, ends_at, location_name, source_url) values (current_setting('test.csu')::uuid, '9d000000-0000-0000-0000-000000000001', 'No link', now() + interval '1 day', now() + interval '1 day 1 hour', 'Gym', 'http://x.com')$q$,
  'External listings need an https source link', '%check%');
select test_helpers.expect_error($q$insert into public.external_events (university_id, nearby_university_id, title, starts_at, ends_at, location_name, source_url) values (current_setting('test.csu')::uuid, '9d000000-0000-0000-0000-000000000001', 'Past', now() - interval '1 day', now() - interval '20 hours', 'Gym', 'https://x.com')$q$,
  'External listings must start in the future', '%future%');

-- ---------------------------------------------------------------------------
-- Shared events from Get Active neighbors: opt-in per event, within the radius
-- ---------------------------------------------------------------------------
select test_helpers.act_as('92000000-0000-0000-0000-000000000005');
insert into public.events (id, university_id, created_by, title, description, category, tags, starts_at, ends_at,
                           location_name, location_address, status)
values ('9c000000-0000-0000-0000-000000000001', current_setting('test.near')::uuid, auth.uid(), 'Near Homecoming Concert',
        'Live music on the quad.', 'arts', '{music}', now() + interval '2 days', now() + interval '2 days 2 hours',
        'The Quad', '1 Near St', 'published');
select test_helpers.expect(
  (select not share_with_nearby from public.events where id = '9c000000-0000-0000-0000-000000000001'),
  'Sharing with nearby campuses is off by default');
select test_helpers.act_as('92000000-0000-0000-0000-000000000006');
insert into public.events (id, university_id, created_by, title, description, category, tags, starts_at, ends_at,
                           location_name, location_address, status, share_with_nearby)
values ('9c000000-0000-0000-0000-000000000002', current_setting('test.far')::uuid, auth.uid(), 'Far Away Fest',
        'Too far to show.', 'arts', '{}', now() + interval '2 days', now() + interval '2 days 2 hours',
        'Lakefront', '1 Far St', 'published', true);

select test_helpers.act_as('92000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  not exists (select 1 from public.next_door_events() where kind = 'shared'),
  'An unshared neighbor event doesn''t show in Next Door');
select test_helpers.expect_error($q$insert into public.event_likes (user_id, event_id) values (auth.uid(), '9c000000-0000-0000-0000-000000000001')$q$,
  'Members cannot like an event that isn''t shared with them', '%row-level security%');

select test_helpers.act_as('92000000-0000-0000-0000-000000000005');
update public.events set share_with_nearby = true where id = '9c000000-0000-0000-0000-000000000001';
select test_helpers.act_as('92000000-0000-0000-0000-000000000007');
update public.events set share_with_nearby = false where id = '9c000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  (select share_with_nearby from public.events where id = '9c000000-0000-0000-0000-000000000001'),
  'A student at the host school cannot turn sharing off');

select test_helpers.act_as('92000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select array_agg(name order by distance_miles) from public.next_door_universities())
    = array['Wilberforce University', 'Near University', 'Far University']
  and (select array_agg(event_count order by distance_miles) from public.next_door_universities()) = array[1, 1, 0],
  'Nearby list: closest first with real upcoming counts (the far school''s shared event is outside the radius)');
select test_helpers.expect(
  (select distance_miles from public.next_door_universities() where name = 'Wilberforce University') = 0.6
  and (select on_get_active from public.next_door_universities() where name = 'Near University'),
  'Distance comes from the two campuses'' coordinates');
select test_helpers.expect(
  (select title = 'Near Homecoming Concert' and kind = 'shared' and going_count = 0 and tags = array['Music']
          and university_name = 'Near University'
   from public.next_door_events('9d000000-0000-0000-0000-000000000001')),
  'The shared event shows under its school with interest labels');
select test_helpers.expect(
  not exists (select 1 from public.events where id = '9c000000-0000-0000-0000-000000000001'),
  'Shared events stay out of the regular events table for other campuses');
select test_helpers.expect(
  private.can_view_event_folder(current_setting('test.near'), '9c000000-0000-0000-0000-000000000001')
  and not private.can_view_event_folder(current_setting('test.far'), '9c000000-0000-0000-0000-000000000002'),
  'Neighbors can load a shared event''s image, not one outside the radius');
select test_helpers.expect(
  (select source_url = 'https://www.wilberforce.edu/events' and kind = 'external' and university_name = 'Wilberforce University'
   from public.next_door_events(null, 'external', '9f000000-0000-0000-0000-000000000001')),
  'One event by kind and id (external listing with its source)');
select test_helpers.expect_error($q$select * from public.next_door_events(null, 'post')$q$, 'Unknown kinds are rejected', '%Unknown event kind%');

-- Likes
insert into public.event_likes (user_id, external_event_id) values ('92000000-0000-0000-0000-000000000002', '9f000000-0000-0000-0000-000000000001');
insert into public.event_likes (user_id, event_id) values (auth.uid(), '9c000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select bool_and(liked) and sum(like_count) = 2 from public.next_door_events()),
  'Likes are recorded for the signed-in member and counted');
select test_helpers.expect_error($q$insert into public.event_likes (user_id, event_id) values (auth.uid(), '9c000000-0000-0000-0000-000000000001')$q$,
  'One like per member per event', '%duplicate%');
select test_helpers.expect_error($q$insert into public.event_likes (user_id, event_id) values (auth.uid(), '9c000000-0000-0000-0000-000000000002')$q$,
  'Cannot like an event outside the radius', '%row-level security%');
delete from public.event_likes where event_id = '9c000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  (select not liked and like_count = 0 from public.next_door_events(null, 'shared')),
  'Unliking works');

-- Who sees Next Door
select test_helpers.act_as('92000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$select * from public.next_door_universities()$q$,
  'Alumni don''t have Next Door', '%isn''t available%');
select test_helpers.expect(not exists (select 1 from public.external_events), 'Alumni cannot read external listings');
select test_helpers.act_as('92000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  not exists (select 1 from public.next_door_universities()),
  'Each university has its own neighbor list');
select test_helpers.act_as_anon();
select test_helpers.expect_error($q$select * from public.next_door_universities()$q$, 'Signed-out visitors have no Next Door');

-- Cancelling a listing hides it
select test_helpers.act_as('92000000-0000-0000-0000-000000000003');
update public.external_events set cancelled_at = now() where id = '9f000000-0000-0000-0000-000000000001';
select test_helpers.expect_error($q$update public.external_events set cancelled_at = null where id = '9f000000-0000-0000-0000-000000000001'$q$,
  'A cancelled listing can''t be restored', '%can''t be restored%');
select test_helpers.act_as('92000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  not exists (select 1 from public.next_door_events(null, 'external'))
  and (select event_count from public.next_door_universities() where name = 'Wilberforce University') = 0,
  'Cancelled listings leave Next Door');

-- Profile fields (3300)
update public.profiles set major = 'Marketing' where id = auth.uid();
select test_helpers.expect((select major = 'Marketing' from public.profiles where id = auth.uid()),
  'Members set their major or program');

select 'next door tests passed';
rollback;
