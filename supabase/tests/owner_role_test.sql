-- =============================================================================
-- Owner role RBAC tests:
--   * Founders with non-school emails (e.g. Alumni) can be made Owner via
--     service_role / operator SQL (private.grant_app_owner_by_email)
--   * Users and regular University Admins cannot self-grant or grant Owner
--   * Direct INSERT/UPDATE/DELETE on public.app_owners is blocked for clients
--   * Owner holds every permission, passes is_university_admin, sees member
--     events, creates school events, and cannot be suspended or unverified
--   * Existing Owners can promote co-founders via public.owner_set_app_owner
--   * Last Owner cannot step down or be removed from authenticated RPC
-- =============================================================================

begin;

do $$
declare
  v_uni         uuid;
  v_owner_id    uuid := gen_random_uuid();
  v_cofounder   uuid := gen_random_uuid();
  v_student_id  uuid := gen_random_uuid();
  v_admin_id    uuid := gen_random_uuid();
  v_perm_total  int;
  v_owner_perms int;
  v_failed      boolean;
  v_dash        jsonb;
  v_detail      jsonb;
  v_list_owner  boolean;
begin
  select id into v_uni from public.universities where slug = 'central-state' limit 1;
  assert v_uni is not null, 'Central State university must exist';

  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values
    (v_owner_id,   'founder1@example.com', now(),
     jsonb_build_object('display_name', 'Founder One', 'account_type', 'alumni', 'university_id', v_uni, 'graduation_year', 2022)),
    (v_cofounder,  'founder2@example.com', now(),
     jsonb_build_object('display_name', 'Founder Two', 'account_type', 'alumni', 'university_id', v_uni, 'graduation_year', 2023)),
    (v_student_id, 'owner.test.stu.csu@centralstate.edu', now(),
     jsonb_build_object('display_name', 'Test Student', 'account_type', 'student', 'university_id', v_uni)),
    (v_admin_id,   'owner.test.fac@centralstate.edu', now(),
     jsonb_build_object('display_name', 'Test Faculty', 'account_type', 'faculty', 'university_id', v_uni, 'job_title', 'Dean'));

  update public.profiles set verification_status = 'verified', verified_at = now() where id = v_admin_id;
  insert into public.university_admins (university_id, user_id) values (v_uni, v_admin_id);

  assert (select verification_status from public.profiles where id = v_owner_id) = 'pending',
    'Non-school Alumni should start pending';

  perform set_config('request.jwt.claim.sub', v_student_id::text, true);
  perform set_config('role', 'authenticated', true);
  v_failed := false;
  begin
    perform public.owner_set_app_owner(v_student_id, true, 'trying to self grant');
  exception when insufficient_privilege then
    v_failed := true;
  end;
  assert v_failed, 'Student must not be able to self-grant Owner';

  perform set_config('request.jwt.claim.sub', v_admin_id::text, true);
  v_failed := false;
  begin
    perform public.owner_set_app_owner(v_owner_id, true, 'admin trying to grant owner');
  exception when insufficient_privilege then
    v_failed := true;
  end;
  assert v_failed, 'University Admin must not be able to grant Owner';

  v_failed := false;
  begin
    insert into public.app_owners (user_id, reason) values (v_admin_id, 'direct insert');
  exception when insufficient_privilege then
    v_failed := true;
  end;
  assert v_failed, 'Authenticated role must not have INSERT on app_owners';

  reset role;
  perform private.grant_app_owner_by_email('founder1@example.com', 'Founder bootstrap');

  assert (select verification_status from public.profiles where id = v_owner_id) = 'verified',
    'Granting Owner must verify pending Alumni profile';
  assert private.is_app_owner_user(v_owner_id), 'Founder1 should be app owner';
  assert private.is_university_admin_user(v_owner_id, v_uni), 'Owner should pass is_university_admin_user';
  assert private.user_sees_member_events(v_owner_id, v_uni), 'Owner must see Active Member events';
  assert private.is_school_host(v_owner_id, v_uni), 'Owner events must be school events';

  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  perform set_config('role', 'authenticated', true);

  select count(*) into v_perm_total from public.permissions;
  select count(*) into v_owner_perms from public.my_permissions();
  assert v_owner_perms = v_perm_total, 'Owner must hold every permission';
  assert exists (select 1 from public.my_roles() where role = 'owner'), 'my_roles must include owner';

  v_dash := public.dashboard_overview();
  assert (v_dash ->> 'is_owner')::boolean = true, 'dashboard_overview.is_owner must be true';
  assert (v_dash ->> 'is_university_admin')::boolean = true, 'dashboard_overview.is_university_admin must be true';

  select is_owner into v_list_owner from public.admin_list_members(p_admins_only => true) where id = v_owner_id;
  assert v_list_owner = true, 'admin_list_members must mark Owner with is_owner = true';

  v_detail := public.admin_member(v_cofounder);
  assert (v_detail ->> 'viewer_is_owner')::boolean = true, 'admin_member.viewer_is_owner must be true for Owner';

  v_failed := false;
  begin
    perform public.owner_set_app_owner(v_owner_id, false, 'stepping down alone');
  exception when check_violation then
    v_failed := true;
  end;
  assert v_failed, 'Cannot remove the last Owner';

  perform public.owner_set_app_owner(v_cofounder, true, 'Co-founder promotion');
  assert (select verification_status from public.profiles where id = v_cofounder) = 'verified',
    'Promoting pending co-founder to Owner must verify them';
  assert private.is_app_owner_user(v_cofounder), 'Founder2 must now be Owner';

  perform set_config('request.jwt.claim.sub', v_admin_id::text, true);
  v_failed := false;
  begin
    perform public.moderation_suspend_member(v_owner_id, 7, 'trying to suspend owner');
  exception when insufficient_privilege then
    v_failed := true;
  end;
  assert v_failed, 'University Admin must not suspend an Owner';

  v_failed := false;
  begin
    perform public.admin_set_verification(v_owner_id, false, 'trying to unverify owner');
  exception when check_violation then
    v_failed := true;
  end;
  assert v_failed, 'University Admin must not remove Owner verification';

  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  perform public.owner_set_app_owner(v_cofounder, false, 'Revoking test co-founder');
  assert not private.is_app_owner_user(v_cofounder), 'Founder2 should no longer be Owner';

  -- Owner can add any verified member as University Admin and remove any University Admin (even the last one)
  perform public.admin_set_university_admin(v_admin_id, false, 'Owner removing last admin');
  assert not exists (select 1 from public.university_admins where user_id = v_admin_id and revoked_at is null),
    'Owner must be able to remove any University Admin';
  perform public.admin_set_university_admin(v_cofounder, true, 'Owner appointing verified alumni admin');
  assert exists (select 1 from public.university_admins where user_id = v_cofounder and revoked_at is null),
    'Owner must be able to appoint any verified member as University Admin';
  perform public.admin_set_university_admin(v_cofounder, false, 'Owner removing appointed admin');

  -- Owner can use Friend Finder end-to-end (settings, candidates, swipe, match, connections)
  perform set_config('request.jwt.claim.sub', v_student_id::text, true);
  insert into public.friend_finder_settings (user_id, university_id, discoverable, intro)
  values (v_student_id, v_uni, true, 'Student');
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  insert into public.friend_finder_settings (user_id, university_id, discoverable, intro)
  values (v_owner_id, v_uni, true, 'Founder');
  assert exists (select 1 from public.friend_finder_candidates(10) where user_id = v_student_id),
    'Owner must see students in Friend Finder';
  perform public.friend_finder_swipe(v_student_id, 'like');
  perform set_config('request.jwt.claim.sub', v_student_id::text, true);
  perform public.friend_finder_swipe(v_owner_id, 'like');
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  assert exists (select 1 from public.my_connections() where user_id = v_student_id),
    'Owner must see Friend Finder matches in my_connections()';
  assert public.alumni_hub() is not null, 'Owner must access alumni_hub()';
end $$;

rollback;
