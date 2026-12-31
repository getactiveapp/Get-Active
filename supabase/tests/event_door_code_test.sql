-- Rolled-back DEV SQL security test suite for F-12 (event rotating door code).
-- Run inside a transaction that always rolls back so zero test data persists.
begin;

do $$
declare
  v_uni         uuid := 'd62a5014-6f93-4ba8-b9d5-2552afb0fd94';
  v_host        uuid := gen_random_uuid();
  v_student1    uuid := gen_random_uuid();
  v_student2    uuid := gen_random_uuid();
  v_student3    uuid := gen_random_uuid();
  v_ev_plain    uuid := gen_random_uuid();
  v_ev_code     uuid := gen_random_uuid();
  v_secret      bytea;
  v_period      smallint;
  v_epoch       bigint;
  v_step        bigint;
  v_curr_code   text;
  v_prev_code   text;
  v_old_code    text;
  v_rpc_code    text;
  v_outcome     text;
  v_forbidden   boolean := false;
  v_audit_fail  integer;
  v_audit_rl    integer;
  i             integer;
begin
  -- 0. Verify secret table has ZERO privileges for anon/authenticated
  if has_table_privilege('anon', 'private.event_door_secrets', 'SELECT')
     or has_table_privilege('authenticated', 'private.event_door_secrets', 'SELECT') then
    raise exception 'FAIL: client roles must not have SELECT on private.event_door_secrets';
  end if;

  -- Create temporary host (faculty) and 3 students
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values
    (v_host,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'doorhost' || left(v_host::text, 6) || '@centralstate.edu', '', now(),
      jsonb_build_object('account_type', 'faculty', 'university_id', v_uni, 'display_name', 'Door Host', 'job_title', 'Director'), now(), now()),
    (v_student1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'doorstu1' || left(v_student1::text, 6) || '.csu@centralstate.edu', '', now(),
      jsonb_build_object('account_type', 'student', 'university_id', v_uni, 'display_name', 'Door Student 1'), now(), now()),
    (v_student2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'doorstu2' || left(v_student2::text, 6) || '.csu@centralstate.edu', '', now(),
      jsonb_build_object('account_type', 'student', 'university_id', v_uni, 'display_name', 'Door Student 2'), now(), now()),
    (v_student3, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'doorstu3' || left(v_student3::text, 6) || '.csu@centralstate.edu', '', now(),
      jsonb_build_object('account_type', 'student', 'university_id', v_uni, 'display_name', 'Door Student 3'), now(), now());

  update public.profiles
  set verification_status = 'verified', verified_at = now()
  where id in (v_host, v_student1, v_student2, v_student3);

  -- Create 2 live events: one without door code, one with door code
  insert into public.events (id, university_id, created_by, host_name, title, description, category, starts_at, ends_at, location_name, location_address, status, published_at, require_door_code)
  values
    (v_ev_plain, v_uni, v_host, 'Door Host', 'Plain Event', 'No code needed', 'sports', now() - interval '10 minutes', now() + interval '2 hours', 'Quad', '1400 Brush Row Rd, Wilberforce, OH', 'published', now(), false),
    (v_ev_code,  v_uni, v_host, 'Door Host', 'Gala Event',  'Door code on',   'sports', now() - interval '10 minutes', now() + interval '2 hours', 'Hall', '1400 Brush Row Rd, Wilberforce, OH', 'published', now(), true);

  -- Geofences for both
  insert into public.event_geofences (event_id, university_id, latitude, longitude, radius_m, opens_minutes_before, updated_by)
  values
    (v_ev_plain, v_uni, 39.7150, -83.8800, 150, 30, v_host),
    (v_ev_code,  v_uni, 39.7150, -83.8800, 150, 30, v_host);

  -- Register all 3 students
  insert into public.event_registrations (event_id, user_id, university_id)
  values
    (v_ev_plain, v_student1, v_uni),
    (v_ev_code,  v_student1, v_uni),
    (v_ev_code,  v_student2, v_uni),
    (v_ev_code,  v_student3, v_uni);

  -- Verify secret was provisioned automatically
  select secret, period_sec into v_secret, v_period
  from private.event_door_secrets where event_id = v_ev_code;
  if v_secret is null then
    raise exception 'FAIL: secret not auto-provisioned for require_door_code=true';
  end if;

  v_epoch := floor(extract(epoch from clock_timestamp()))::bigint;
  v_step  := v_epoch / v_period;
  v_curr_code := private.compute_door_code(v_secret, v_step);
  v_prev_code := private.compute_door_code(v_secret, v_step - 1);
  v_old_code  := private.compute_door_code(v_secret, v_step - 2);

  -- 1. Host CAN read live code
  perform set_config('request.jwt.claim.sub', v_host::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  select code into v_rpc_code from public.get_event_door_code(v_ev_code);
  if v_rpc_code is null or char_length(v_rpc_code) <> 6 then
    raise exception 'FAIL: host did not receive valid 6-digit door code (got %)', v_rpc_code;
  end if;

  -- 2. Non-host student CANNOT read live code
  perform set_config('request.jwt.claim.sub', v_student1::text, true);
  begin
    perform * from public.get_event_door_code(v_ev_code);
  exception when sqlstate '42501' then
    v_forbidden := true;
  end;
  if not v_forbidden then
    raise exception 'FAIL: non-host student was able to call get_event_door_code';
  end if;

  -- 3. Event WITHOUT require_door_code checks in unchanged without a code
  select outcome into v_outcome from public.check_in(v_ev_plain, 39.7150, -83.8800, 10, false, 'app', null);
  if v_outcome <> 'verified' then
    raise exception 'FAIL: plain event check-in should be verified, got %', v_outcome;
  end if;

  -- 4. Door-code event: missing code -> door_code_required
  select outcome into v_outcome from public.check_in(v_ev_code, 39.7150, -83.8800, 10, false, 'app', null);
  if v_outcome <> 'door_code_required' then
    raise exception 'FAIL: expected door_code_required, got %', v_outcome;
  end if;

  -- 5. Wrong code -> invalid_door_code + audit logged
  select outcome into v_outcome from public.check_in(v_ev_code, 39.7150, -83.8800, 10, false, 'app', '000000');
  if v_outcome <> 'invalid_door_code' then
    raise exception 'FAIL: expected invalid_door_code for wrong code, got %', v_outcome;
  end if;

  -- 6. Expired code (step - 2) -> invalid_door_code
  select outcome into v_outcome from public.check_in(v_ev_code, 39.7150, -83.8800, 10, false, 'app', v_old_code);
  if v_outcome <> 'invalid_door_code' then
    raise exception 'FAIL: expected invalid_door_code for expired step-2 code, got %', v_outcome;
  end if;

  -- 7. Immediately previous code (step - 1) -> verified
  select outcome into v_outcome from public.check_in(v_ev_code, 39.7150, -83.8800, 10, false, 'app', v_prev_code);
  if v_outcome <> 'verified' then
    raise exception 'FAIL: expected verified for previous-window code, got %', v_outcome;
  end if;

  -- 8. Current code (step) -> verified (student2)
  perform set_config('request.jwt.claim.sub', v_student2::text, true);
  select outcome into v_outcome from public.check_in(v_ev_code, 39.7150, -83.8800, 10, false, 'app', v_curr_code);
  if v_outcome <> 'verified' then
    raise exception 'FAIL: expected verified for current-window code, got %', v_outcome;
  end if;

  -- 9. Brute-force rate limit (student3): 5 wrong codes -> 6th attempt blocked even with valid code
  perform set_config('request.jwt.claim.sub', v_student3::text, true);
  for i in 1..5 loop
    select outcome into v_outcome from public.check_in(v_ev_code, 39.7150, -83.8800, 10, false, 'app', '11111' || i::text);
    if v_outcome <> 'invalid_door_code' then
      raise exception 'FAIL: attempt % expected invalid_door_code, got %', i, v_outcome;
    end if;
  end loop;
  select outcome into v_outcome from public.check_in(v_ev_code, 39.7150, -83.8800, 10, false, 'app', v_curr_code);
  if v_outcome <> 'door_code_rate_limited' then
    raise exception 'FAIL: expected door_code_rate_limited after 5 failed guesses, got %', v_outcome;
  end if;

  -- 10. Audit log entries recorded
  select count(*) into v_audit_fail from public.audit_log where target_id = v_ev_code::text and action = 'attendance.door_code_failed';
  select count(*) into v_audit_rl   from public.audit_log where target_id = v_ev_code::text and action = 'attendance.door_code_rate_limited';
  if v_audit_fail < 7 or v_audit_rl < 1 then
    raise exception 'FAIL: expected audit rows (failed=%, rl=%)', v_audit_fail, v_audit_rl;
  end if;

  raise notice 'ALL 10 EVENT DOOR CODE SQL TESTS PASSED (audit_fail=%, audit_rl=%)', v_audit_fail, v_audit_rl;
end $$;

rollback;
