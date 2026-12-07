-- RLS / RBAC regression tests (spec §56 "Security": unauthorized database access,
-- role escalation, private data exposure). Runs inside one transaction and rolls
-- back, so it never leaves data behind. Any failed assertion aborts with an error.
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

-- Asserts that a statement fails (permission / RLS / trigger).
create function test_helpers.expect_error(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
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

grant usage on schema test_helpers to anon, authenticated;
grant execute on all functions in schema test_helpers to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Fixtures (as postgres)
-- ---------------------------------------------------------------------------
insert into public.universities (id, name, short_name, slug)
values ('00000000-0000-0000-0000-0000000000b2', 'Other University', 'OU', 'other-university');

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'student@csu.test',  '{"account_type":"student","display_name":"Sam Student"}'),
  ('00000000-0000-0000-0000-00000000000b', 'faculty@csu.test',  '{"account_type":"faculty"}'),
  ('00000000-0000-0000-0000-00000000000c', 'staff@csu.test',    '{"account_type":"staff"}'),
  ('00000000-0000-0000-0000-00000000000d', 'admin@csu.test',    '{"account_type":"staff"}'),
  ('00000000-0000-0000-0000-00000000000e', 'unverified@csu.test','{"account_type":"student"}'),
  ('00000000-0000-0000-0000-00000000000f', 'student@ou.test',   '{"account_type":"student"}'),
  ('00000000-0000-0000-0000-000000000010', 'alum@csu.test',     '{"account_type":"alumni"}'),
  ('00000000-0000-0000-0000-000000000011', 'sneaky@csu.test',   '{"account_type":"active_member"}'),
  ('00000000-0000-0000-0000-000000000012', 'sneaky2@csu.test',  '{"account_type":"active_alum"}');

select test_helpers.expect(
  (select count(*) = 9 from public.profiles), 'auth trigger creates a profile per user');
select test_helpers.expect(
  (select account_type = 'student' from public.profiles where id = '00000000-0000-0000-0000-000000000011'),
  'active_member cannot be self-selected at sign-up');
select test_helpers.expect(
  (select account_type = 'student' from public.profiles where id = '00000000-0000-0000-0000-000000000012'),
  'active_alum cannot be self-selected at sign-up');
select test_helpers.expect(
  (select account_type = 'faculty' and verification_status = 'unverified'
     from public.profiles where id = '00000000-0000-0000-0000-00000000000b'),
  'faculty sign-up starts unverified');

-- Verify affiliations (in production: Phase 2 verification flow / service role).
update public.profiles p
set university_id = u.id, verification_status = 'verified', verified_at = now()
from public.universities u
where u.slug = 'central-state'
  and p.id in ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b',
               '00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000d',
               '00000000-0000-0000-0000-000000000010');
update public.profiles
set university_id = (select id from public.universities where slug = 'central-state')
where id = '00000000-0000-0000-0000-00000000000e';
update public.profiles
set university_id = '00000000-0000-0000-0000-0000000000b2', verification_status = 'verified',
    verified_at = now()
where id = '00000000-0000-0000-0000-00000000000f';

insert into public.university_admins (university_id, user_id)
select id, '00000000-0000-0000-0000-00000000000d' from public.universities where slug = 'central-state';

-- ---------------------------------------------------------------------------
-- Anonymous
-- ---------------------------------------------------------------------------
select test_helpers.act_as_anon();
select test_helpers.expect((select count(*) >= 2 from public.universities), 'anon can list universities');
select test_helpers.expect_error('select * from public.profiles', 'anon cannot read profiles');
select test_helpers.expect_error('select public.my_permissions()', 'anon cannot call my_permissions');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Student
-- ---------------------------------------------------------------------------
select test_helpers.act_as('00000000-0000-0000-0000-00000000000a');
select test_helpers.expect(
  (select count(*) = 0 from public.profiles where university_id = '00000000-0000-0000-0000-0000000000b2'),
  'student cannot see profiles at another university');
select test_helpers.expect(
  (select count(*) = 5 from public.profiles),
  'student sees only verified members of their own university');
select test_helpers.expect(
  not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-00000000000e'),
  'student cannot see unverified accounts');
update public.profiles set bio = 'Go Marauders!' where id = '00000000-0000-0000-0000-00000000000a';
select test_helpers.expect(
  (select bio = 'Go Marauders!' from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  'student can edit own bio');
select test_helpers.expect_error(
  $$update public.profiles set account_type = 'faculty' where id = '00000000-0000-0000-0000-00000000000a'$$,
  'student cannot change own account_type');
select test_helpers.expect_error(
  $$update public.profiles set university_id = '00000000-0000-0000-0000-0000000000b2' where id = '00000000-0000-0000-0000-00000000000a'$$,
  'verified student cannot switch university');
update public.profiles set bio = 'hacked' where id = '00000000-0000-0000-0000-00000000000b';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select bio = '' from public.profiles where id = '00000000-0000-0000-0000-00000000000b'),
  'student cannot edit another user''s profile');
select test_helpers.act_as('00000000-0000-0000-0000-00000000000a');
select test_helpers.expect_error(
  $$insert into public.university_admins (university_id, user_id, granted_by)
    select id, '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a'
    from public.universities where slug = 'central-state'$$,
  'student cannot make themselves a university admin');
select test_helpers.expect_error(
  $$insert into public.audit_log (action) values ('x.y')$$, 'student cannot write audit log');
select test_helpers.expect((select count(*) = 0 from public.audit_log), 'student cannot read audit log');
select test_helpers.expect(
  'events.register' in (select permission from public.my_permissions())
    and 'posts.create' not in (select permission from public.my_permissions())
    and 'events.create' not in (select permission from public.my_permissions()),
  'student: base campus permissions only (no posting / event creation)');
select test_helpers.expect_error(
  $$insert into public.role_permissions values ('student', 'posts.create')$$,
  'student cannot edit role permissions');

-- Active Member application
insert into public.active_member_applications
  (applicant_id, university_id, organization_name, organization_category, applicant_role_title, description)
select '00000000-0000-0000-0000-00000000000a', id, 'CSU Step Team', 'Performing Arts', 'President',
       'We perform at campus events and host weekly practices open to all students.'
from public.universities where slug = 'central-state';
select test_helpers.reset_actor();
select set_config('test.app_id', (select id::text from public.active_member_applications limit 1), false);
select test_helpers.act_as('00000000-0000-0000-0000-00000000000a');
select test_helpers.expect_error(
  $$update public.active_member_applications set status = 'approved'
    where applicant_id = '00000000-0000-0000-0000-00000000000a'$$,
  'applicant cannot approve their own application');
select test_helpers.expect_error(
  $$select public.review_active_member_application(
      current_setting('test.app_id')::uuid, true)$$,
  'student cannot review applications via RPC');
select test_helpers.reset_actor();

-- Unverified user
select test_helpers.act_as('00000000-0000-0000-0000-00000000000e');
select test_helpers.expect((select count(*) = 0 from public.my_permissions()), 'unverified user has no permissions');
select test_helpers.expect((select count(*) = 1 from public.profiles), 'unverified user sees only themselves');
select test_helpers.expect_error(
  $$insert into public.active_member_applications
      (applicant_id, university_id, organization_name, organization_category, applicant_role_title, description)
    select '00000000-0000-0000-0000-00000000000e', id, 'Club', 'Social', 'Lead',
           'An application from an unverified account should be refused.'
    from public.universities where slug = 'central-state'$$,
  'unverified user cannot apply for Active Member');
select test_helpers.reset_actor();

-- Faculty / Staff / Alumni defaults
select test_helpers.act_as('00000000-0000-0000-0000-00000000000b');
select test_helpers.expect(
  'posts.create' in (select permission from public.my_permissions())
    and 'analytics.view_university' in (select permission from public.my_permissions())
    and 'applications.review_active_member' not in (select permission from public.my_permissions()),
  'faculty: posts + university analytics; approval only when authorized');
select test_helpers.expect_error(
  $$select public.review_active_member_application(
      current_setting('test.app_id')::uuid, true)$$,
  'faculty without a grant cannot review applications');
select test_helpers.reset_actor();

select test_helpers.act_as('00000000-0000-0000-0000-00000000000c');
select test_helpers.expect(
  'events.create' in (select permission from public.my_permissions())
    and 'analytics.view_university' not in (select permission from public.my_permissions()),
  'staff: event creation without university-wide analytics');
select test_helpers.expect(
  (select count(*) = 0 from public.active_member_applications), 'staff cannot read applications');
select test_helpers.reset_actor();

select test_helpers.act_as('00000000-0000-0000-0000-000000000010');
select test_helpers.expect(
  'posts.view' in (select permission from public.my_permissions())
    and 'posts.create' not in (select permission from public.my_permissions()),
  'alumni: can view, cannot post');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- University Admin
-- ---------------------------------------------------------------------------
select test_helpers.act_as('00000000-0000-0000-0000-00000000000d');
select test_helpers.expect(
  (select count(*) from public.my_permissions()) = (select count(*) from public.permissions),
  'university admin holds every permission at their university');
select test_helpers.expect(
  exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-00000000000e'),
  'admin can see unverified accounts at their university');
select test_helpers.expect(
  not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-00000000000f'),
  'admin cannot see profiles at another university');
select test_helpers.expect_error(
  $$insert into public.user_permission_grants (user_id, university_id, permission, granted_by)
    select '00000000-0000-0000-0000-00000000000b', id, 'users.manage', '00000000-0000-0000-0000-00000000000d'
    from public.universities where slug = 'central-state'$$,
  'admin cannot hand out non-grantable permissions individually');
select test_helpers.expect_error(
  $$insert into public.user_permission_grants (user_id, university_id, permission, granted_by)
    values ('00000000-0000-0000-0000-00000000000f', '00000000-0000-0000-0000-0000000000b2',
            'applications.review_active_member', '00000000-0000-0000-0000-00000000000d')$$,
  'admin cannot grant permissions at another university');
insert into public.user_permission_grants (user_id, university_id, permission, granted_by)
select '00000000-0000-0000-0000-00000000000b', id, 'applications.review_active_member',
       '00000000-0000-0000-0000-00000000000d'
from public.universities where slug = 'central-state';
select test_helpers.reset_actor();

-- Authorized faculty approves the application
select test_helpers.act_as('00000000-0000-0000-0000-00000000000b');
select test_helpers.expect(
  (select count(*) = 1 from public.active_member_applications), 'authorized faculty can read applications');
select public.review_active_member_application(
  current_setting('test.app_id')::uuid, true, 'Welcome aboard');
select test_helpers.reset_actor();

select test_helpers.expect(
  (select account_type = 'active_member' from public.profiles where id = '00000000-0000-0000-0000-00000000000a'),
  'approval upgrades the applicant to Active Member');

select test_helpers.act_as('00000000-0000-0000-0000-00000000000a');
select test_helpers.expect(
  'posts.create' in (select permission from public.my_permissions())
    and 'organizations.manage_own' in (select permission from public.my_permissions()),
  'Active Member creator permissions activate after approval');
select test_helpers.reset_actor();

select test_helpers.act_as('00000000-0000-0000-0000-00000000000d');
select test_helpers.expect(
  (select count(*) >= 3 from public.audit_log
    where action in ('role.granted', 'application.approved', 'profile.privileged_change')),
  'role grants, approvals and privileged profile changes are audited');
select test_helpers.expect_error(
  $$delete from public.audit_log$$, 'even admins cannot delete audit records');
select test_helpers.reset_actor();

select test_helpers.act_as('00000000-0000-0000-0000-00000000000f');
select test_helpers.expect((select count(*) = 0 from public.audit_log), 'other university cannot read CSU audit log');
select test_helpers.reset_actor();

rollback;
