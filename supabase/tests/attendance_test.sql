-- 1900: attendance (I'm Here, check-in areas, anti-abuse, visibility, notices).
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

-- 1 Ana student, 2 Fay faculty (host), 3 Adam (University Admin), 4 Al alumni,
-- 5 Ben student (not going), 6 Sam staff (not the host), 7 Olga (admin elsewhere), 8 Cy student
select test_helpers.sign_up('70000000-0000-0000-0000-000000000001', 'ana7.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ana Student"}', true);
select test_helpers.sign_up('70000000-0000-0000-0000-000000000002', 'fay7@centralstate.edu',
  '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('70000000-0000-0000-0000-000000000003', 'adam7.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('70000000-0000-0000-0000-000000000004', 'al7@example.com',
  '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('70000000-0000-0000-0000-000000000005', 'ben7.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ben Student"}', true);
select test_helpers.sign_up('70000000-0000-0000-0000-000000000006', 'sam7@centralstate.edu',
  '{"account_type":"staff","display_name":"Sam Staff","job_title":"Coordinator"}', true);
select test_helpers.sign_up('70000000-0000-0000-0000-000000000007', 'olga7@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2010,'university_id', current_setting('test.other')), true);
select test_helpers.sign_up('70000000-0000-0000-0000-000000000008', 'cy7.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Cy Student"}', true);
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '70000000-0000-0000-0000-00000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, '70000000-0000-0000-0000-000000000003'),
  (current_setting('test.other')::uuid, '70000000-0000-0000-0000-000000000007');

-- Events by Fay; times are then moved by the test (as the database owner).
create function test_helpers.make_event(p_id uuid, p_title text, p_starts interval, p_ends interval)
returns void language plpgsql as $$
begin
  perform test_helpers.act_as('70000000-0000-0000-0000-000000000002');
  insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at,
                             location_name, location_address, description, status)
  values (p_id, current_setting('test.csu')::uuid, auth.uid(), p_title, 'sports',
          now() + interval '3 days', now() + interval '3 days 2 hours', 'Quad Lawn',
          '1 University Way, Wilberforce, OH', 'Check-in test event on the quad.', 'published');
  perform test_helpers.reset_actor();
end $$;
create function test_helpers.move(p_id uuid, p_starts interval, p_ends interval)
returns void language sql as $$
  update public.events set starts_at = now() + p_starts, ends_at = now() + p_ends where id = p_id;
$$;
create function test_helpers.go(p_user uuid, p_event uuid) returns void language plpgsql as $$
begin
  perform test_helpers.act_as(p_user);
  insert into public.event_registrations (event_id, user_id) values (p_event, p_user);
  perform test_helpers.reset_actor();
end $$;
-- Runs check_in as a user and returns the outcome.
create function test_helpers.try(p_user uuid, p_event uuid, p_lat double precision, p_lon double precision,
  p_acc double precision default 10, p_mocked boolean default false)
returns text language plpgsql as $$
declare v text;
begin
  perform test_helpers.act_as(p_user);
  select outcome into v from public.check_in(p_event, p_lat, p_lon, p_acc, p_mocked);
  perform test_helpers.reset_actor();
  return v;
end $$;
grant execute on all functions in schema test_helpers to anon, authenticated;

-- Venue centre 39.7100, -83.8800. 1/1000 degree of latitude ≈ 111 m.
select test_helpers.make_event('a7000000-0000-0000-0000-000000000001', 'Hoops (starts in 10 min)', interval '10 minutes', interval '2 hours');
select test_helpers.make_event('a7000000-0000-0000-0000-000000000002', 'Later game (in 2 h)', interval '2 hours', interval '4 hours');
select test_helpers.make_event('a7000000-0000-0000-0000-000000000003', 'Ended game', interval '-3 hours', interval '-1 hour');
select test_helpers.make_event('a7000000-0000-0000-0000-000000000004', 'No area set', interval '-10 minutes', interval '1 hour');
select test_helpers.go('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001');
select test_helpers.go('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000002');
select test_helpers.go('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000004');
select test_helpers.go('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000001');
select test_helpers.go('70000000-0000-0000-0000-000000000008', 'a7000000-0000-0000-0000-000000000001');
select test_helpers.go('70000000-0000-0000-0000-000000000006', 'a7000000-0000-0000-0000-000000000001');
select test_helpers.go('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000003');
select test_helpers.move('a7000000-0000-0000-0000-000000000001', interval '10 minutes', interval '2 hours');
select test_helpers.move('a7000000-0000-0000-0000-000000000002', interval '2 hours', interval '4 hours');
select test_helpers.move('a7000000-0000-0000-0000-000000000003', interval '-3 hours', interval '-1 hour');
select test_helpers.move('a7000000-0000-0000-0000-000000000004', interval '-10 minutes', interval '1 hour');

-- ---------------------------------------------------------------------------
-- Check-in areas: hosts only, server-stamped, audited
-- ---------------------------------------------------------------------------
select test_helpers.act_as('70000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into public.event_geofences (event_id, latitude, longitude) values ('a7000000-0000-0000-0000-000000000001', 39.71, -83.88)$q$,
  'Students cannot set a check-in area', '%row-level security%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000006');
select test_helpers.expect_error($q$insert into public.event_geofences (event_id, latitude, longitude) values ('a7000000-0000-0000-0000-000000000001', 39.71, -83.88)$q$,
  'Staff who aren''t the host cannot set a check-in area', '%row-level security%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$insert into public.event_geofences (event_id, latitude, longitude) values ('a7000000-0000-0000-0000-000000000001', 39.71, -83.88)$q$,
  'Admins of another university cannot set a check-in area');
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$insert into public.event_geofences (event_id, latitude, longitude, radius_m) values ('a7000000-0000-0000-0000-000000000001', 39.71, -83.88, 5000)$q$,
  'Radius must be 25–1000 m', '%check constraint%');
select test_helpers.expect_error($q$insert into public.event_geofences (event_id, latitude, longitude, university_id) values ('a7000000-0000-0000-0000-000000000001', 39.71, -83.88, current_setting('test.other')::uuid)$q$,
  'Clients cannot choose the university', '%permission denied%');
insert into public.event_geofences (event_id, latitude, longitude, radius_m, opens_minutes_before) values
  ('a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800, 100, 15),
  ('a7000000-0000-0000-0000-000000000002', 39.7100, -83.8800, 100, 15),
  ('a7000000-0000-0000-0000-000000000003', 39.7100, -83.8800, 100, 15);
select test_helpers.reset_actor();
select test_helpers.expect(
  (select bool_and(university_id = current_setting('test.csu')::uuid and updated_by = '70000000-0000-0000-0000-000000000002')
   from public.event_geofences),
  'University and editor are set by the server');
select test_helpers.expect(
  (select count(*) from public.audit_log where action = 'event.check_in_area_set'
     and actor_id = '70000000-0000-0000-0000-000000000002') = 3,
  'Setting a check-in area is audit logged');

select test_helpers.act_as('70000000-0000-0000-0000-000000000005');
select test_helpers.expect((select count(*) from public.event_geofences) = 3, 'Members can see check-in areas of events they can see');
update public.event_geofences set radius_m = 1000;
select test_helpers.act_as('70000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.event_geofences) = 0, 'Other universities see no check-in areas');
select test_helpers.act_as_anon();
select test_helpers.expect_error('select count(*) from public.event_geofences', 'Signed-out visitors cannot read check-in areas');
select test_helpers.reset_actor();
select test_helpers.expect((select max(radius_m) from public.event_geofences) = 100, 'Students cannot widen a check-in area');

-- ---------------------------------------------------------------------------
-- I'm Here: the database decides
-- ---------------------------------------------------------------------------
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800) = 'not_registered',
  'You must select I''m Going first');
select test_helpers.expect(
  (select count(*) from public.role_permissions
   where role in ('alumni', 'active_alum') and permission in ('attendance.check_in', 'attendance.view_own')) = 4,
  'Alumni and Active Alum can check in and see their own history (2300)');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000007', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800) = 'not_found',
  'Another university''s members cannot check in');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000002', 39.7100, -83.8800) = 'not_open_yet',
  'I''m Here is closed until the window opens');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000004', 39.7100, -83.8800) = 'no_check_in_area',
  'Events without a check-in area cannot be checked into');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 39.7115, -83.8800) = 'outside_area',
  'Outside the radius (~167 m) is rejected');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 39.7109083, -83.8800) = 'outside_area',
  'Just past the edge (~101 m) is rejected');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800, 250) = 'low_accuracy',
  'Poor GPS (±250 m) is rejected');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800, 5, true) = 'mock_location',
  'Mock locations are rejected');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 91, -83.8800) = 'invalid_location',
  'Impossible coordinates are rejected');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 39.7108903, -83.8800, 20) = 'verified',
  'Inside the edge (~99 m) with good GPS is verified');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800) = 'already_checked_in',
  'A second I''m Here is not a second record');
select test_helpers.expect(
  (select count(*) = 1 and min(distance_m) = 99 and min(accuracy_m) = 20 and min(radius_m) = 100
          and min(university_id::text) = current_setting('test.csu') and min(status::text) = 'verified'
   from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000001'),
  'Attendance links student, event, university, time, status, distance, accuracy and radius');
select test_helpers.expect(
  (select count(*) from information_schema.columns
   where table_name in ('event_attendance') and column_name in ('latitude', 'longitude')) = 0
  and (select count(*) from information_schema.columns
   where table_schema = 'private' and table_name = 'check_in_attempts' and column_name in ('latitude', 'longitude')) = 0,
  'Member coordinates are never stored');
select test_helpers.expect(
  (select count(*) from public.notifications where user_id = '70000000-0000-0000-0000-000000000001'
     and category = 'attendance' and title like 'You’re checked in%') = 1,
  'The member gets an attendance confirmation');
select test_helpers.expect(
  (select count(*) from private.check_in_attempts where user_id = '70000000-0000-0000-0000-000000000001') = 9,
  'Every attempt is logged (outcome, distance, accuracy only)');

select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000003', 39.7100, -83.8800) = 'ended',
  'I''m Here closes when the event ends');
update public.events set status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Rain'
where id = 'a7000000-0000-0000-0000-000000000002';
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000002', 39.7100, -83.8800) = 'cancelled',
  'Cancelled events cannot be checked into');

-- Clients cannot write attendance directly
select test_helpers.act_as('70000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$insert into public.event_attendance (event_id, user_id, university_id, distance_m, accuracy_m, radius_m) values ('a7000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid, 0, 1, 100)$q$,
  'Members cannot insert attendance rows', '%permission denied%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$update public.event_attendance set status = 'revoked'$q$,
  'Hosts cannot edit attendance rows', '%permission denied%');
select test_helpers.expect_error($q$delete from public.event_attendance$q$,
  'Hosts cannot delete attendance rows', '%permission denied%');
select test_helpers.act_as_anon();
select test_helpers.expect_error($q$select * from public.check_in('a7000000-0000-0000-0000-000000000001', 39.71, -83.88, 5, false)$q$,
  'Signed-out visitors cannot call check_in', '%permission denied%');
select test_helpers.reset_actor();

-- Attempt limits: 10 tries per event per 10 minutes
select test_helpers.try('70000000-0000-0000-0000-000000000008', 'a7000000-0000-0000-0000-000000000001', 39.72, -83.88)
from generate_series(1, 10);
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000008', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800) = 'rate_limited',
  'After 10 tries in 10 minutes I''m Here is paused, even from inside the area');
select test_helpers.expect(
  (select count(*) from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000008') = 0,
  'Rate-limited tries record no attendance');

-- ---------------------------------------------------------------------------
-- "I'm Here is open" notices (pg_cron)
-- ---------------------------------------------------------------------------
select test_helpers.expect(private.send_check_in_open_notices() = 3,
  'Going members who can check in (now including alumni) are told I''m Here is open, not those already checked in');
select test_helpers.expect(private.send_check_in_open_notices() = 0, 'The notice is sent once');
select test_helpers.expect(
  (select array_agg(user_id::text order by user_id) from public.notifications
   where category = 'attendance' and title like 'I’m Here is open%')
  = array['70000000-0000-0000-0000-000000000004', '70000000-0000-0000-0000-000000000006',
          '70000000-0000-0000-0000-000000000008'],
  'Notices go to Al, Sam and Cy only');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000006', 'a7000000-0000-0000-0000-000000000001', 39.7101, -83.8801, 8) = 'verified',
  'Staff who are going can check in too');

-- ---------------------------------------------------------------------------
-- Who can see attendance
-- ---------------------------------------------------------------------------
select test_helpers.act_as('70000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select array_agg(user_id::text) from public.event_attendance) = array['70000000-0000-0000-0000-000000000001'],
  'Students see only their own attendance history');
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
select test_helpers.expect((select count(*) from public.event_attendance) = 2, 'Hosts see attendance for their events');
select test_helpers.act_as('70000000-0000-0000-0000-000000000006');
select test_helpers.expect(
  (select array_agg(user_id::text) from public.event_attendance) = array['70000000-0000-0000-0000-000000000006'],
  'Staff who aren''t the host see only their own');
select test_helpers.act_as('70000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) from public.event_attendance) = 2, 'University Admins see university attendance');
select test_helpers.act_as('70000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.event_attendance) = 0, 'Other universities see none');
select test_helpers.act_as_anon();
select test_helpers.expect_error('select count(*) from public.event_attendance', 'Signed-out visitors cannot read attendance');
select test_helpers.reset_actor();

-- A grant of attendance.view_university lets non-admin staff see it
insert into public.user_permission_grants (university_id, user_id, permission, granted_by)
values (current_setting('test.csu')::uuid, '70000000-0000-0000-0000-000000000006', 'attendance.view_university',
        '70000000-0000-0000-0000-000000000003');
select test_helpers.act_as('70000000-0000-0000-0000-000000000006');
select test_helpers.expect((select count(*) from public.event_attendance) = 2, 'Granted staff see university attendance');
select test_helpers.reset_actor();

-- Cancelling the RSVP afterwards keeps the attendance record
select test_helpers.act_as('70000000-0000-0000-0000-000000000001');
delete from public.event_registrations where event_id = 'a7000000-0000-0000-0000-000000000001' and user_id = auth.uid();
select test_helpers.expect((select count(*) from public.event_attendance) = 1, 'Attendance survives cancelling I''m Going');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Voiding a check-in (University Admins, audited)
-- ---------------------------------------------------------------------------
select set_config('test.att', (select id::text from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000001'), false);
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select public.revoke_attendance(current_setting('test.att')::uuid, 'Shared phone')$q$,
  'Hosts cannot void a check-in', '%University Admins%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.revoke_attendance(current_setting('test.att')::uuid, 'Shared phone')$q$,
  'Admins of another university cannot void a check-in', '%University Admins%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$select public.revoke_attendance(current_setting('test.att')::uuid, ' ')$q$,
  'A reason is required', '%reason%');
select public.revoke_attendance(current_setting('test.att')::uuid, 'Checked in for a friend');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select status::text = 'revoked' and revoked_by = '70000000-0000-0000-0000-000000000003'
   from public.event_attendance where id = current_setting('test.att')::uuid)
  and (select count(*) from public.audit_log where action = 'attendance.revoked'
         and target_id = current_setting('test.att')) = 1
  and (select count(*) from public.notifications where user_id = '70000000-0000-0000-0000-000000000001'
         and title like 'Check-in removed%') = 1,
  'Admins can void a check-in; it is audit logged and the member is told');
select test_helpers.go('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800) = 'revoked',
  'A voided check-in cannot be redone by the member');


-- ---------------------------------------------------------------------------
-- 2300 decisions: 50 m default, 30 m accuracy, alumni, background source
-- ---------------------------------------------------------------------------
select test_helpers.sign_up('70000000-0000-0000-0000-000000000009', 'ari7@example.com',
  '{"account_type":"alumni","display_name":"Ari Active Alum","graduation_year":2012}', true);
select test_helpers.sign_up('70000000-0000-0000-0000-00000000000a', 'mo7.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Mo Promoter"}', true);
update public.profiles set verification_status = 'verified', verified_at = now()
where id in ('70000000-0000-0000-0000-000000000009', '70000000-0000-0000-0000-00000000000a');
update public.profiles set account_type = 'active_alum' where id = '70000000-0000-0000-0000-000000000009';
update public.profiles set account_type = 'active_member' where id = '70000000-0000-0000-0000-00000000000a';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = '70000000-0000-0000-0000-00000000000a'; -- 5400: paid

select test_helpers.make_event('a7000000-0000-0000-0000-000000000005', 'Default radius game', interval '10 minutes', interval '2 hours');
select test_helpers.move('a7000000-0000-0000-0000-000000000005', interval '10 minutes', interval '2 hours');
select test_helpers.act_as('70000000-0000-0000-0000-00000000000a');
insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at, location_name,
                           location_address, description, status)
values ('a7000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, auth.uid(), 'Mo''s party', 'lifestyle',
        now() + interval '10 minutes', now() + interval '2 hours', 'The Spot',
        '5 Campus Dr, Wilberforce, OH', 'Party hosted by an Active Member.', 'published');
select test_helpers.reset_actor();
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
insert into public.event_geofences (event_id, latitude, longitude) values ('a7000000-0000-0000-0000-000000000005', 39.7100, -83.8800);
select test_helpers.reset_actor();
select test_helpers.expect(
  (select radius_m = 50 and opens_minutes_before = 15 from public.event_geofences
   where event_id = 'a7000000-0000-0000-0000-000000000005'),
  'A new check-in area defaults to 50 m, opening 15 minutes early');
select test_helpers.expect((select max_accuracy_m = 30 from private.attendance_limits()), 'GPS must be accurate to 30 m');

select test_helpers.go('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000005');
select test_helpers.go('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000005');
select test_helpers.go('70000000-0000-0000-0000-000000000009', 'a7000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000005', 39.7106, -83.8800) = 'outside_area',
  '67 m away is outside a 50 m area');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000005', 39.7102, -83.8800, 31) = 'low_accuracy',
  'A ±31 m fix is too imprecise for a 50 m area');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000005', 39.7102, -83.8800, 30) = 'verified',
  'A ±30 m fix about 22 m from the centre is accepted');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000005', 39.7100, -83.8800) = 'verified',
  'Alumni can check in at school events');
-- Background source is recorded, with identical verification.
select test_helpers.act_as('70000000-0000-0000-0000-000000000009');
select test_helpers.expect(
  (select outcome from public.check_in('a7000000-0000-0000-0000-000000000005', 39.7106, -83.8800, 10, false, 'background')) = 'outside_area',
  'Background check-ins face the same distance rule');
select test_helpers.expect(
  (select outcome from public.check_in('a7000000-0000-0000-0000-000000000005', 39.7100, -83.8800, 10, false, 'background')) = 'verified',
  'Active Alum can check in, automatically');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select method from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000009') = 'background'
  and (select method from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000004') = 'geofence',
  'The record keeps whether it was a tap or an automatic check-in');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000006', 39.7100, -83.8800) = 'not_found',
  'Alumni cannot check in at Active Member events (they can''t see them)');
select test_helpers.act_as('70000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select count(*) from public.event_attendance) = 1, 'Alumni see their own history');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Only University Admins remove or review check-ins
-- ---------------------------------------------------------------------------
insert into public.user_permission_grants (university_id, user_id, permission, granted_by) values
  (current_setting('test.csu')::uuid, '70000000-0000-0000-0000-000000000006', 'events.manage_any',
   '70000000-0000-0000-0000-000000000003');
select set_config('test.att5', (select id::text from public.event_attendance
                                where user_id = '70000000-0000-0000-0000-000000000004'), false);
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select public.revoke_attendance(current_setting('test.att5')::uuid, 'Not allowed')$q$,
  'The event host cannot remove a check-in', '%University Admins%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000006');
select test_helpers.expect(private.can_manage_event('70000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid),
  'Sam can manage any event (events.manage_any)');
select test_helpers.expect_error($q$select public.revoke_attendance(current_setting('test.att5')::uuid, 'Not allowed')$q$,
  'Staff with events.manage_any and attendance grants cannot remove a check-in', '%University Admins%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$select public.revoke_attendance(current_setting('test.att5')::uuid, 'My own')$q$,
  'Members cannot remove their own check-in', '%University Admins%');
select test_helpers.expect_error($q$delete from public.event_attendance$q$, 'No role can delete attendance directly', '%permission denied%');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select status::text = 'verified' from public.event_attendance where id = current_setting('test.att5')::uuid),
  'The check-in is untouched after the refused attempts');

-- ---------------------------------------------------------------------------
-- Manual check-in: pending until a University Admin decides
-- ---------------------------------------------------------------------------
create function test_helpers.manual(p_user uuid, p_event uuid, p_name text, p_year integer, p_email text,
                                    p_reason text default 'no_gps_signal')
returns text language plpgsql as $$
declare v text;
begin
  perform test_helpers.act_as(p_user);
  select outcome into v from public.manual_check_in(p_event, p_name, p_year, p_email, p_reason);
  perform test_helpers.reset_actor();
  return v;
end $$;
grant execute on function test_helpers.manual(uuid, uuid, text, integer, text, text) to authenticated;

select test_helpers.go('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005');
select test_helpers.go('70000000-0000-0000-0000-000000000008', 'a7000000-0000-0000-0000-000000000005');
select test_helpers.go('70000000-0000-0000-0000-000000000006', 'a7000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben Student', 2027, 'ana7.csu@centralstate.edu') = 'email_mismatch',
  'The email must be the member''s own account email');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben Student', 2027, 'ben7@gmail.com') = 'invalid_email',
  'The email must follow the university''s student email rule (domain)');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben Student', 2027, 'ben7@centralstate.edu') = 'invalid_email',
  'An employee-style address is not a student email');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben', 2027, 'ben7.csu@centralstate.edu') = 'invalid_name',
  'A full name (first and last) is required');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben 123', 2027, 'ben7.csu@centralstate.edu') = 'invalid_name',
  'Names can''t contain digits');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben Student', 1900, 'ben7.csu@centralstate.edu') = 'invalid_year',
  'The class year must be plausible');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben Student', 2027, 'ben7.csu@centralstate.edu', 'bored') = 'invalid_reason',
  'The reason must be one the app offers');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000003', 'Ana Student', 2027, 'ana7.csu@centralstate.edu') = 'ended',
  'Manual check-in closes when the event ends');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000004', 'Ana Student', 2027, 'ana7.csu@centralstate.edu') = 'no_check_in_area',
  'Manual check-in needs a check-in area too');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000007', 'a7000000-0000-0000-0000-000000000005', 'Olga Other', 2010, 'olga7@example.com') = 'not_found',
  'Other universities cannot use it');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000006', 'Al Alumni', 2015, 'al7.csu@centralstate.edu') = 'not_found',
  'Alumni cannot request a check-in at events they can''t see');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000005', 'Ana Student', 2027, 'ana7.csu@centralstate.edu') = 'already_checked_in',
  'Someone already checked in cannot also request a manual one');
select test_helpers.expect(
  (select count(*) = 0 from public.event_attendance where method = 'manual'),
  'None of the refused requests left a record');

select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', '  Ben   Student ', 2027, ' Ben7.CSU@centralstate.edu ', 'permission_denied') = 'requested',
  'A valid request is accepted (the form is trimmed and normalised)');
select test_helpers.expect(
  (select status::text = 'pending' and method = 'manual' and manual_full_name = 'Ben Student'
          and manual_class_year = 2027 and distance_m is null and accuracy_m is null and checked_in_at is not null
   from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000005'),
  'It is stored as a pending manual record with no location data');
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000005', 'a7000000-0000-0000-0000-000000000005', 'Ben Student', 2027, 'ben7.csu@centralstate.edu') = 'already_requested',
  'Only one request per event');
select test_helpers.expect(
  (select count(*) = 1 from public.audit_log where action = 'attendance.manual_requested'
     and actor_id = '70000000-0000-0000-0000-000000000005')
  and (select count(*) = 1 from public.notifications where user_id = '70000000-0000-0000-0000-000000000003'
         and title = 'Manual check-in to review'),
  'The request is audit logged and University Admins are told');

-- Who sees what
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
select test_helpers.expect(
  (select status::text = 'pending' and manual_full_name = 'Ben Student' from public.event_attendance
   where user_id = '70000000-0000-0000-0000-000000000005'),
  'The host sees the manual check-in, flagged pending');
select test_helpers.expect((select count(*) = 0 from public.event_manual_check_ins), 'The host does not see the typed email');
select test_helpers.expect((select count(*) = 0 from public.list_pending_manual_attendance()), 'The host has no review list');
select test_helpers.expect_error($q$select public.review_manual_attendance((select id from public.event_attendance where method = 'manual' limit 1), true)$q$,
  'The host cannot approve a manual check-in', '%University Admins%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000006');
select test_helpers.expect_error($q$select public.review_manual_attendance((select id from public.event_attendance where method = 'manual' limit 1), true)$q$,
  'Staff with events.manage_any cannot approve a manual check-in', '%University Admins%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) = 0 from public.event_attendance where method = 'manual'), 'Other students cannot see it');
select test_helpers.act_as('70000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  (select student_email = 'ben7.csu@centralstate.edu' from public.event_manual_check_ins),
  'The member sees what they sent');
select test_helpers.expect_error($q$update public.event_attendance set status = 'verified'$q$,
  'Members cannot approve themselves', '%permission denied%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) = 0 from public.list_pending_manual_attendance()),
  'Admins of other universities see nothing to review');
select test_helpers.expect_error($q$select public.review_manual_attendance((select id from public.event_attendance where method = 'manual' limit 1), true)$q$,
  'Admins of other universities cannot review', '%University Admins%');
select test_helpers.act_as('70000000-0000-0000-0000-000000000003');
select test_helpers.expect(
  (select count(*) = 1 and min(account_email) = 'ben7.csu@centralstate.edu' and min(student_email) = 'ben7.csu@centralstate.edu'
          and min(full_name) = 'Ben Student' and min(class_year) = 2027
   from public.list_pending_manual_attendance()),
  'A University Admin sees the request with the account it came from');
select set_config('test.man1', (select attendance_id::text from public.list_pending_manual_attendance()), false);
select public.review_manual_attendance(current_setting('test.man1')::uuid, true, 'Verified with the host');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select status::text = 'verified' and method = 'manual' and reviewed_by = '70000000-0000-0000-0000-000000000003'
          and reviewed_at is not null from public.event_attendance where id = current_setting('test.man1')::uuid)
  and (select count(*) = 1 from public.audit_log where action = 'attendance.manual_approved'
         and target_id = current_setting('test.man1'))
  and (select count(*) = 1 from public.notifications where user_id = '70000000-0000-0000-0000-000000000005'
         and title like 'Check-in approved%'),
  'Approving verifies it, records the admin, audits it and tells the member');
select test_helpers.act_as('70000000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$select public.review_manual_attendance(current_setting('test.man1')::uuid, false, 'Too late')$q$,
  'A reviewed request cannot be reviewed again', '%waiting for review%');
select test_helpers.reset_actor();

-- Rejecting (alumni use the student address rule; the account email isn't compared)
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000009', 'a7000000-0000-0000-0000-000000000005', 'Ari Alum', 2012, 'ari7.csu@centralstate.edu', 'unsupported_device') = 'already_checked_in',
  'Ari already checked in automatically');
delete from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000004'
  and event_id = 'a7000000-0000-0000-0000-000000000005';
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000005', 'Al Alumni', 2015, 'al7.csu@centralstate.edu', 'location_off') = 'requested',
  'Alumni can request a manual check-in with a student-format email');
select set_config('test.man2', (select id::text from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000004'
                                 and event_id = 'a7000000-0000-0000-0000-000000000005'), false);
select test_helpers.act_as('70000000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$select public.review_manual_attendance(current_setting('test.man2')::uuid, false)$q$,
  'Rejecting needs a reason', '%reason%');
select public.review_manual_attendance(current_setting('test.man2')::uuid, false, 'Not on the guest list');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select status::text = 'revoked' and revoke_reason = 'Not on the guest list' and revoked_by = '70000000-0000-0000-0000-000000000003'
   from public.event_attendance where id = current_setting('test.man2')::uuid)
  and (select count(*) = 1 from public.audit_log where action = 'attendance.manual_rejected' and target_id = current_setting('test.man2')),
  'Rejecting records the reason and is audited');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000005', 39.7100, -83.8800) = 'revoked'
  and test_helpers.manual('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000005', 'Al Alumni', 2015, 'al7.csu@centralstate.edu') = 'revoked',
  'A rejected request can''t be redone either way');

-- A pending request becomes a verified location check-in if GPS later works
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000008', 'a7000000-0000-0000-0000-000000000005', 'Cy Student', 2026, 'cy7.csu@centralstate.edu', 'no_gps_signal') = 'requested',
  'Cy asks for a manual check-in');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000008', 'a7000000-0000-0000-0000-000000000005', 39.7101, -83.8800) = 'verified',
  'A good GPS fix after a manual request is verified');
select test_helpers.expect(
  (select count(*) = 1 and min(method) = 'geofence' and min(status::text) = 'verified' and min(distance_m) is not null
       from public.event_attendance where user_id = '70000000-0000-0000-0000-000000000008'
         and event_id = 'a7000000-0000-0000-0000-000000000005'),
  'A good GPS fix upgrades the pending request in place');

-- Rate limits: tries per hour and requests per day; manual tries don't use up GPS tries
select test_helpers.manual('70000000-0000-0000-0000-000000000006', 'a7000000-0000-0000-0000-000000000005', 'S', 2027, 'x@y.z')
from generate_series(1, 10);
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000006', 'a7000000-0000-0000-0000-000000000005', 'Sam Staff', 2027, 'sam7@centralstate.edu') = 'rate_limited',
  'After 10 manual tries in an hour the form is paused');
select test_helpers.expect(
  test_helpers.try('70000000-0000-0000-0000-000000000006', 'a7000000-0000-0000-0000-000000000005', 39.7100, -83.8800) = 'verified',
  'Manual tries don''t use up the GPS tries');
insert into private.check_in_attempts (event_id, user_id, outcome, attempted_at)
select 'a7000000-0000-0000-0000-000000000005', '70000000-0000-0000-0000-000000000008', 'manual_requested', now() - interval '5 hours'
from generate_series(1, 3);
select test_helpers.expect(
  test_helpers.manual('70000000-0000-0000-0000-000000000008', 'a7000000-0000-0000-0000-000000000005', 'Cy Student', 2026, 'cy7.csu@centralstate.edu') = 'rate_limited',
  'At most 3 manual requests per member per day');

-- Event details: publishing needs an address and a description (2300)
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
select test_helpers.expect_error(
  $q$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name, description, status)
     values (current_setting('test.csu')::uuid, auth.uid(), 'No address', 'arts', now() + interval '1 day',
             now() + interval '1 day 1 hour', 'Hall', 'A long enough description.', 'published')$q$,
  'Published events need an address', '%address%');
select test_helpers.expect_error(
  $q$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name, location_address, status)
     values (current_setting('test.csu')::uuid, auth.uid(), 'No description', 'arts', now() + interval '1 day',
             now() + interval '1 day 1 hour', 'Hall', '9 Main St, Wilberforce, OH', 'published')$q$,
  'Published events need a description', '%description%');
select test_helpers.reset_actor();

-- Retention: attempts older than 30 days are removed by the job
insert into private.check_in_attempts (event_id, user_id, attempted_at, outcome)
values ('a7000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000005', now() - interval '31 days', 'outside_area');
select private.send_check_in_open_notices();
select test_helpers.expect(
  (select count(*) from private.check_in_attempts where attempted_at < now() - interval '30 days') = 0,
  'Attempt logs older than 30 days are deleted');

-- Area removal is audited, and the area goes with the event
select test_helpers.act_as('70000000-0000-0000-0000-000000000002');
delete from public.event_geofences where event_id = 'a7000000-0000-0000-0000-000000000003';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) from public.audit_log where action = 'event.check_in_area_removed') = 1,
  'Removing a check-in area is audit logged');
delete from public.events where id = 'a7000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  (select count(*) from public.event_geofences where event_id = 'a7000000-0000-0000-0000-000000000001') = 0
  and (select count(*) from public.event_attendance where event_id = 'a7000000-0000-0000-0000-000000000001') = 0,
  'Check-in areas and attendance cascade with the event');

-- 2100: deleting an account that edited a check-in area works (FK set null
-- doesn't re-stamp the area or write audit noise), including the host's own events.
select test_helpers.act_as('70000000-0000-0000-0000-000000000003');
update public.event_geofences set radius_m = 200 where event_id = 'a7000000-0000-0000-0000-000000000002';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select updated_by = '70000000-0000-0000-0000-000000000003' from public.event_geofences
   where event_id = 'a7000000-0000-0000-0000-000000000002')
  and (select count(*) from public.audit_log where action = 'event.check_in_area_changed') = 1,
  'Admins can edit any area; edits are stamped and audited');
delete from auth.users where id = '70000000-0000-0000-0000-000000000003';
select test_helpers.expect(
  (select updated_by is null and radius_m = 200 from public.event_geofences
   where event_id = 'a7000000-0000-0000-0000-000000000002')
  and (select count(*) from public.audit_log where action = 'event.check_in_area_changed') = 1,
  'Deleting the editor''s account clears updated_by without re-stamping or auditing');
select set_config('test.audits', (select count(*)::text from public.audit_log), false);
select set_config('test.remaining_areas', (select count(*)::text from public.event_geofences), false);
select set_config('test.remaining_attendance', (select count(*)::text from public.event_attendance), false);
delete from auth.users where id = '70000000-0000-0000-0000-000000000002';
select test_helpers.expect(
  (select created_by is null from public.events where id = 'a7000000-0000-0000-0000-000000000002')
  and current_setting('test.remaining_areas')::int > 0
  and (select count(*) from public.event_geofences)::text = current_setting('test.remaining_areas')
  and (select count(*) from public.event_attendance)::text = current_setting('test.remaining_attendance')
  and (select updated_by is null and radius_m = 200 from public.event_geofences
       where event_id = 'a7000000-0000-0000-0000-000000000002')
  and (select count(*) from public.audit_log where action = 'event.check_in_area_removed')::int = 1,
  'Deleting a host''s account preserves their events and areas without extra audit rows');

rollback;
