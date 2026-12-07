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
                             location_name, status)
  values (p_id, current_setting('test.csu')::uuid, auth.uid(), p_title, 'sports',
          now() + interval '3 days', now() + interval '3 days 2 hours', 'Quad Lawn', 'published');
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
  test_helpers.try('70000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000001', 39.7100, -83.8800) = 'not_allowed',
  'Alumni don''t have attendance.check_in by default');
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
select test_helpers.expect(private.send_check_in_open_notices() = 2,
  'Going members who can check in are told I''m Here is open (not alumni, not those already checked in)');
select test_helpers.expect(private.send_check_in_open_notices() = 0, 'The notice is sent once');
select test_helpers.expect(
  (select array_agg(user_id::text order by user_id) from public.notifications
   where category = 'attendance' and title like 'I’m Here is open%')
  = array['70000000-0000-0000-0000-000000000006', '70000000-0000-0000-0000-000000000008'],
  'Notices go to Sam and Cy only');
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
delete from auth.users where id = '70000000-0000-0000-0000-000000000002';
select test_helpers.expect(
  (select count(*) from public.event_geofences) = 0
  and (select count(*) from public.audit_log where action = 'event.check_in_area_removed')::int = 1,
  'Deleting a host''s account removes their events and areas without extra audit rows');

rollback;
