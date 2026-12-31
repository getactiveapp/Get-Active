-- =============================================================================
-- Beta off switch + minimum version (migration 8600)
--   * app_config is a single seeded row: app_locked false, no minimums
--   * anon and authenticated can read it; only app owners can update it;
--     nobody can insert or delete it through the API
--   * get_app_config() reports is_owner from app_owners
--   * while app_locked is on, pushes are not queued or sent for non-owners,
--     owners still get pushes, and in-app notifications are still stored
-- =============================================================================

begin;

do $$
declare
  v_uni     uuid;
  v_owner   uuid := gen_random_uuid();
  v_student uuid := gen_random_uuid();
  v_cfg     jsonb;
  v_failed  boolean;
  v_n       integer;
begin
  select id into v_uni from public.universities where slug = 'central-state' limit 1;
  assert v_uni is not null, 'Central State university must exist';

  -- Seed
  assert (select count(*) from public.app_config) = 1, 'app_config has exactly one row';
  assert (select app_locked from public.app_config) = false, 'app_locked starts false';
  assert (select min_ios_version is null and min_ios_build is null and min_android_version is null
                 and min_android_build is null from public.app_config), 'no minimum versions seeded';

  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values
    (v_owner, 'beta.owner@example.com', now(),
     jsonb_build_object('display_name', 'Beta Owner', 'account_type', 'alumni', 'university_id', v_uni, 'graduation_year', 2022)),
    (v_student, 'beta.switch.stu.csu@centralstate.edu', now(),
     jsonb_build_object('display_name', 'Beta Student', 'account_type', 'student', 'university_id', v_uni));
  insert into public.app_owners (user_id) values (v_owner);

  -- anon can read
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'anon', true);
  assert (select count(*) from public.app_config) = 1, 'anon can read app_config';
  assert (select app_locked from public.app_config) = false, 'anon reads the beta flag from the table';
  v_failed := false;
  begin
    perform public.get_app_config();
  exception when insufficient_privilege then v_failed := true;
  end;
  assert v_failed, 'anon cannot call get_app_config';
  v_failed := false;
  begin
    update public.app_config set app_locked = true;
  exception when insufficient_privilege then v_failed := true;
  end;
  assert v_failed, 'anon cannot update app_config';

  -- authenticated non-owner can read, cannot update
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_student::text, true);
  assert (select count(*) from public.app_config) = 1, 'authenticated can read app_config';
  v_cfg := public.get_app_config();
  assert (v_cfg ->> 'is_owner')::boolean = false, 'student is not an owner';
  update public.app_config set app_locked = true;
  perform set_config('role', 'postgres', true);
  assert (select app_locked from public.app_config) = false, 'non-owner update changes nothing';
  perform set_config('role', 'authenticated', true);
  v_failed := false;
  begin
    insert into public.app_config (id) values (true);
  exception when insufficient_privilege then v_failed := true;
  end;
  assert v_failed, 'authenticated cannot insert app_config';
  v_failed := false;
  begin
    delete from public.app_config;
  exception when insufficient_privilege then v_failed := true;
  end;
  assert v_failed, 'authenticated cannot delete app_config';

  -- owner can update
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  v_cfg := public.get_app_config();
  assert (v_cfg ->> 'is_owner')::boolean = true, 'owner is reported as owner';
  update public.app_config set app_locked = true, min_ios_build = 16;
  perform set_config('role', 'postgres', true);
  assert (select app_locked from public.app_config) = true, 'owner can turn app_locked on';
  assert (select min_ios_build from public.app_config) = 16, 'owner can set a minimum build';
  assert (select updated_by from public.app_config) = v_owner, 'updated_by records the owner';

  -- revoked owner loses write access
  update public.app_owners set revoked_at = now() where user_id = v_owner;
  perform set_config('role', 'authenticated', true);
  update public.app_config set app_locked = false;
  perform set_config('role', 'postgres', true);
  assert (select app_locked from public.app_config) = true, 'revoked owner cannot change app_config';
  assert (public.get_app_config() ->> 'is_owner') is not null, 'get_app_config still works';
  update public.app_owners set revoked_at = null where user_id = v_owner;

  -- constraints
  v_failed := false;
  begin
    update public.app_config set min_android_version = 'v2';
  exception when check_violation then v_failed := true;
  end;
  assert v_failed, 'minimum version must be numeric dotted';
  v_failed := false;
  begin
    update public.app_config set android_update_url = 'http://example.com';
  exception when check_violation then v_failed := true;
  end;
  assert v_failed, 'update URL must be https';

  -- Owners can edit the screen text
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  update public.app_config set gate_title = 'Back soon', gate_message = 'Maintenance tonight.',
    update_title = 'Update needed', update_message = 'Please install the latest version.';
  v_cfg := public.get_app_config();
  perform set_config('role', 'postgres', true);
  assert v_cfg ->> 'gate_title' = 'Back soon' and v_cfg ->> 'update_message' = 'Please install the latest version.',
    'owners can edit the lock and update screen text';
  v_failed := false;
  begin
    update public.app_config set gate_title = '';
  exception when check_violation then v_failed := true;
  end;
  assert v_failed, 'an empty title is rejected (use NULL for the default)';
  update public.app_config set gate_title = null, gate_message = null, update_title = null, update_message = null;

  -- Push suppression ---------------------------------------------------------
  update public.app_config set app_locked = false, min_ios_build = null;
  insert into public.push_tokens (user_id, token, platform) values
    (v_owner, 'ExponentPushToken[betaowner0001]', 'ios'),
    (v_student, 'ExponentPushToken[betastudent01]', 'android');

  -- Queued while beta is running
  insert into public.notifications (user_id, university_id, category, title, body)
  values (v_student, v_uni, 'account', 'Before beta end', 'queued');
  assert (select count(*) from private.push_outbox o join public.notifications n on n.id = o.notification_id
           where n.title = 'Before beta end' and o.status = 'pending') = 1,
    'pushes are queued normally while the beta is running';

  update public.app_config set app_locked = true;

  insert into public.notifications (user_id, university_id, category, title, body)
  values (v_student, v_uni, 'account', 'After beta end student', 'not queued'),
         (v_owner, v_uni, 'account', 'After beta end owner', 'queued');
  assert (select count(*) from private.push_outbox o join public.notifications n on n.id = o.notification_id
           where n.title = 'After beta end student') = 0,
    'no push is queued for a non-owner while app_locked is on';
  assert (select count(*) from public.notifications where title = 'After beta end student') = 1,
    'the in-app notification is still stored for the non-owner';
  assert (select count(*) from private.push_outbox o join public.notifications n on n.id = o.notification_id
           where n.title = 'After beta end owner' and o.status = 'pending') = 1,
    'owners still get pushes while app_locked is on';

  -- Pending pushes queued before the flip are skipped at send time for non-owners.
  perform private.push_send_due();
  assert (select o.status || ':' || coalesce(o.error, '') from private.push_outbox o
            join public.notifications n on n.id = o.notification_id where n.title = 'Before beta end')
         = 'skipped:app_locked',
    'pending non-owner pushes are skipped before sending while app_locked is on';
  assert (select o.status from private.push_outbox o
            join public.notifications n on n.id = o.notification_id where n.title = 'After beta end owner')
         <> 'skipped' or
         (select o.error from private.push_outbox o
            join public.notifications n on n.id = o.notification_id where n.title = 'After beta end owner') is distinct from 'app_locked',
    'owner pushes are not skipped as app_locked';

  -- Turning it off restores pushes
  update public.app_config set app_locked = false;
  insert into public.notifications (user_id, university_id, category, title, body)
  values (v_student, v_uni, 'account', 'Beta back on', 'queued');
  assert (select count(*) from private.push_outbox o join public.notifications n on n.id = o.notification_id
           where n.title = 'Beta back on' and o.status = 'pending') = 1,
    'pushes resume for everyone when app_locked is turned off';

  raise notice 'ok: beta off switch tests passed';
end;
$$;

rollback;
