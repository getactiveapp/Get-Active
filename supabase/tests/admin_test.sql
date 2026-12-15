-- 4100-4400: Phase 10 Faculty / Staff / University Admin (analytics, dashboard, members and
-- roles, settings, audit log, event list, attendance corrections). RBAC denials for every role.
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
-- Runs p_sql as p_user (null = anon) and expects it to fail.
create function test_helpers.denied(p_user uuid, p_sql text, p_label text) returns void language plpgsql as $$
begin
  if p_user is null then perform test_helpers.act_as_anon(); else perform test_helpers.act_as(p_user); end if;
  perform test_helpers.expect_error(p_sql, p_label);
  perform test_helpers.reset_actor();
end $$;
create function test_helpers.notified(p_user uuid, p_like text) returns boolean language sql security definer as $$
  select exists (select 1 from public.notifications n where n.user_id = p_user and n.title like p_like);
$$;
create function test_helpers.audited(p_action text, p_user uuid) returns boolean language sql security definer as $$
  select exists (select 1 from public.audit_log a where a.action = p_action
                 and (a.target_id = p_user::text or a.metadata ->> 'user_id' = p_user::text));
$$;
create function test_helpers.has_perm(p_perm text) returns boolean language sql as $$
  select p_perm in (select permission from public.my_permissions());
$$;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);
insert into public.universities (slug, name, timezone, latitude, longitude)
values ('other-a', 'Other Admin University', 'America/Chicago', 40.0, -83.0);
select set_config('test.other', (select id::text from public.universities where slug = 'other-a'), false);

-- 1 Stu student, 2 Fay faculty, 3 Sam staff, 4 Mo Active Member, 5 Al alumni, 6 Ari Active Alum,
-- 7 Ada staff + University Admin, 8 Olga (admin at another university), 9 Pat pending faculty,
-- 10 Fred faculty, 11 Sue student
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000001', 'stu-a.csu@centralstate.edu', '{"account_type":"student","display_name":"Stu Student","graduation_year":2027}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000002', 'fay-a@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000003', 'sam-a@centralstate.edu', '{"account_type":"staff","display_name":"Sam Staff","job_title":"Dining"}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000004', 'mo-a.csu@centralstate.edu', '{"account_type":"student","display_name":"Mo Member"}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000005', 'al-a@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000006', 'ari-a@example.com', '{"account_type":"alumni","display_name":"Ari Active Alum","graduation_year":2012}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000007', 'ada-a@centralstate.edu', '{"account_type":"staff","display_name":"Ada Admin","job_title":"Dean of Students"}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000008', 'olga-a@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2010,'university_id', current_setting('test.other')), true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000009', 'pat-a@centralstate.edu', '{"account_type":"faculty","display_name":"Pat Pending","job_title":"Lecturer"}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000010', 'fred-a@centralstate.edu', '{"account_type":"faculty","display_name":"Fred Faculty","job_title":"Chair"}', true);
select test_helpers.sign_up('a1000000-0000-0000-0000-000000000011', 'sue-a.csu@centralstate.edu', '{"account_type":"student","display_name":"Sue Student","graduation_year":2026}', true);
update public.profiles set account_type = 'active_member' where id = 'a1000000-0000-0000-0000-000000000004';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = 'a1000000-0000-0000-0000-000000000004'; -- 5400: paid
update public.profiles set account_type = 'active_alum' where id = 'a1000000-0000-0000-0000-000000000006';
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like 'a1000000-0000-0000-0000-0000000000%' and id <> 'a1000000-0000-0000-0000-000000000009';
update public.profiles set verification_status = 'pending', verified_at = null
where id = 'a1000000-0000-0000-0000-000000000009';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, 'a1000000-0000-0000-0000-000000000007'),
  (current_setting('test.other')::uuid, 'a1000000-0000-0000-0000-000000000008');

-- Events: Fay hosts a past event and an upcoming one; Sam hosts one.
select test_helpers.act_as('a1000000-0000-0000-0000-000000000002');
insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at,
                           location_name, location_address, description, status)
values ('a1e00000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(), 'Past lecture', 'academics',
        now() + interval '1 hour', now() + interval '2 hours', 'Hall A', '1 University Way, Wilberforce, OH',
        'A lecture for the admin tests.', 'published'),
       ('a1e00000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, auth.uid(), 'Upcoming panel', 'academics',
        now() + interval '3 days', now() + interval '3 days 2 hours', 'Hall B', '1 University Way, Wilberforce, OH',
        'A panel for the admin tests.', 'published');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000003');
insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at,
                           location_name, location_address, description, status)
values ('a1e00000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, auth.uid(), 'Dining tasting', 'lifestyle',
        now() + interval '2 days', now() + interval '2 days 1 hour', 'Cafe', '2 University Way, Wilberforce, OH',
        'Tasting hosted by dining.', 'published');
select test_helpers.reset_actor();
insert into public.event_registrations (event_id, user_id, university_id) values
  ('a1e00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid),
  ('a1e00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000011', current_setting('test.csu')::uuid),
  ('a1e00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', current_setting('test.csu')::uuid),
  ('a1e00000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid);
-- Move the first event into the past, then record check-ins (as the server would).
update public.events set starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '2 hours'
where id = 'a1e00000-0000-0000-0000-000000000001';
insert into public.event_attendance (id, event_id, user_id, university_id, checked_in_at, distance_m, accuracy_m, radius_m)
values ('a1a00000-0000-0000-0000-000000000001', 'a1e00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001',
        current_setting('test.csu')::uuid, now() - interval '2 days', 10, 8, 50),
       ('a1a00000-0000-0000-0000-000000000002', 'a1e00000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004',
        current_setting('test.csu')::uuid, now() - interval '2 days', 20, 9, 50);

-- ---------------------------------------------------------------------------
-- RBAC denials: every non-admin role, anon, a pending account and another school's admin
-- ---------------------------------------------------------------------------
do $$
declare
  u record;
  f record;
begin
  for u in
    select * from (values
      ('a1000000-0000-0000-0000-000000000001'::uuid, 'Student'),
      ('a1000000-0000-0000-0000-000000000002'::uuid, 'Faculty'),
      ('a1000000-0000-0000-0000-000000000003'::uuid, 'Staff'),
      ('a1000000-0000-0000-0000-000000000004'::uuid, 'Active Member'),
      ('a1000000-0000-0000-0000-000000000005'::uuid, 'Alumni'),
      ('a1000000-0000-0000-0000-000000000006'::uuid, 'Active Alum'),
      ('a1000000-0000-0000-0000-000000000009'::uuid, 'Pending faculty'),
      (null::uuid, 'Anonymous')) as t(id, label)
  loop
    for f in
      select * from (values
        ($q$select public.admin_list_members()$q$, 'list members'),
        ($q$select public.admin_member('a1000000-0000-0000-0000-000000000011')$q$, 'read a member'),
        ($q$select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000010', true, 'Promote')$q$, 'appoint an admin'),
        ($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000010', 'events.manage_any', null, 'Grant')$q$, 'grant a permission'),
        ($q$select public.admin_revoke_permission(gen_random_uuid(), 'Remove')$q$, 'revoke a permission'),
        ($q$select public.admin_change_account_type('a1000000-0000-0000-0000-000000000010', 'staff', 'Switch')$q$, 'change an account type'),
        ($q$select public.admin_set_verification('a1000000-0000-0000-0000-000000000011', false, 'Remove')$q$, 'remove verification'),
        ($q$select public.admin_audit_log()$q$, 'read the audit log'),
        ($q$select public.reinstate_attendance('a1a00000-0000-0000-0000-000000000001', 'Restore')$q$, 'restore a check-in'),
        ($q$select public.attendance_corrections('a1e00000-0000-0000-0000-000000000001')$q$, 'see attendance corrections')
      ) as t(sql, label)
    loop
      perform test_helpers.denied(u.id, f.sql, u.label || ' cannot ' || f.label);
    end loop;
    if u.label <> 'Faculty' then
      perform test_helpers.denied(u.id, $q$select public.university_analytics(30)$q$,
        u.label || ' cannot see university analytics');
      perform test_helpers.denied(u.id, $q$select public.admin_event_list()$q$,
        u.label || ' cannot list every event');
    end if;
  end loop;
end $$;

-- Another university's admin can't reach this school's data.
do $$
declare f record;
begin
  for f in
    select * from (values
      ($q$select public.admin_member('a1000000-0000-0000-0000-000000000011')$q$, 'read a member here'),
      ($q$select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000010', true, 'Promote')$q$, 'appoint an admin here'),
      ($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000010', 'events.manage_any', null, 'Grant')$q$, 'grant a permission here'),
      ($q$select public.admin_change_account_type('a1000000-0000-0000-0000-000000000010', 'staff', 'Switch')$q$, 'change an account type here'),
      ($q$select public.admin_set_verification('a1000000-0000-0000-0000-000000000011', false, 'Remove')$q$, 'remove verification here'),
      ($q$select public.reinstate_attendance('a1a00000-0000-0000-0000-000000000001', 'Restore')$q$, 'restore a check-in here'),
      ($q$select public.attendance_corrections('a1e00000-0000-0000-0000-000000000001')$q$, 'see corrections here')
    ) as t(sql, label)
  loop
    perform test_helpers.denied('a1000000-0000-0000-0000-000000000008', f.sql, 'Another school''s admin cannot ' || f.label);
  end loop;
end $$;
select test_helpers.act_as('a1000000-0000-0000-0000-000000000008');
select test_helpers.expect(not exists (select 1 from public.admin_list_members()
                                       where id::text like 'a1000000-0000-0000-0000-0000000000%'
                                         and id <> 'a1000000-0000-0000-0000-000000000008'),
  'Another school''s admin sees only their own members');
select test_helpers.expect((public.university_analytics(30) -> 'events' ->> 'check_ins_in_period')::int = 0,
  'Another school''s analytics don''t include this school''s check-ins');
select test_helpers.expect(not exists (select 1 from public.admin_audit_log()
                                       where coalesce(metadata ->> 'user_id', target_id) <> 'a1000000-0000-0000-0000-000000000008'),
  'Another school''s admin sees only their own school''s audit records');
select test_helpers.expect(not exists (select 1 from public.admin_event_list('past')), 'Another school''s admin sees no events from here');
select test_helpers.reset_actor();
select test_helpers.expect(
  not has_function_privilege('anon', 'public.record_activity()', 'execute')
  and not has_function_privilege('anon', 'public.dashboard_overview()', 'execute')
  and not has_function_privilege('anon', 'public.university_analytics(integer)', 'execute'),
  'Anonymous callers can''t execute the Phase 10 functions');
select test_helpers.expect(
  not has_table_privilege('authenticated', 'private.member_activity_days', 'select'),
  'Members can''t read the activity table');

-- ---------------------------------------------------------------------------
-- Activity days
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a1000000-0000-0000-0000-000000000001');
select public.record_activity();
select public.record_activity();
select test_helpers.act_as('a1000000-0000-0000-0000-000000000004');
select public.record_activity();
select test_helpers.act_as('a1000000-0000-0000-0000-000000000009');
select public.record_activity();
select test_helpers.reset_actor();
select test_helpers.expect((select count(*) from private.member_activity_days
                            where user_id = 'a1000000-0000-0000-0000-000000000001') = 1,
  'Activity is recorded once per day');
select test_helpers.expect(not exists (select 1 from private.member_activity_days
                                       where user_id = 'a1000000-0000-0000-0000-000000000009'),
  'Unverified accounts aren''t counted as active');
insert into private.member_activity_days values
  ('a1000000-0000-0000-0000-000000000011', current_setting('test.csu')::uuid, current_date - 10),
  ('a1000000-0000-0000-0000-000000000011', current_setting('test.csu')::uuid, current_date - 500);
select test_helpers.expect(private.purge_member_activity_days() = 1, 'Activity older than 400 days is purged');

-- ---------------------------------------------------------------------------
-- University analytics
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a1000000-0000-0000-0000-000000000002');
select set_config('test.a', public.university_analytics(30)::text, false);
select test_helpers.reset_actor();
select test_helpers.expect((current_setting('test.a')::jsonb -> 'active_users' ->> 'today')::int = 2,
  'Faculty see active users today (2)');
select test_helpers.expect((current_setting('test.a')::jsonb -> 'active_users' ->> 'in_period')::int = 3,
  'Active users in the period count distinct members (3)');
select test_helpers.expect((current_setting('test.a')::jsonb -> 'events' ->> 'check_ins_in_period')::int = 2,
  'Check-ins in the period (2)');
select test_helpers.expect((current_setting('test.a')::jsonb -> 'events' ->> 'registrations_in_period')::int = 4,
  'Registrations in the period (4)');
select test_helpers.expect((current_setting('test.a')::jsonb -> 'events' ->> 'ended_registrations')::int = 3
  and (current_setting('test.a')::jsonb -> 'events' ->> 'ended_check_ins')::int = 2,
  'Show-up inputs for ended events: 2 of 3');
select test_helpers.expect((current_setting('test.a')::jsonb -> 'participation' ->> 'checked_in')::int = 2
  and (current_setting('test.a')::jsonb -> 'participation' ->> 'registered')::int = 3,
  'Student participation counts Students and Active Members');
select test_helpers.expect((current_setting('test.a')::jsonb -> 'members' -> 'by_type' ->> 'faculty')::int = 2
  and (current_setting('test.a')::jsonb -> 'members' ->> 'pending_verification')::int = 1,
  'Members by account type and pending verifications');
select test_helpers.expect(jsonb_array_length(current_setting('test.a')::jsonb -> 'trends' -> 'points') = 12,
  'Trends have 12 points');
select test_helpers.expect((select sum((p ->> 'check_ins')::int) from jsonb_array_elements(current_setting('test.a')::jsonb -> 'trends' -> 'points') p) = 2,
  'Trend check-ins add up');
select test_helpers.expect((current_setting('test.a')::jsonb -> 'popular_events' -> 0 ->> 'title') = 'Past lecture',
  'Popular events are ordered by registrations');
select test_helpers.expect(current_setting('test.a') not like '%a1000000-%'
  and current_setting('test.a') not like '%stu-a%' and current_setting('test.a') not like '%Stu Student%',
  'Analytics contain no member ids, emails or names');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select public.university_analytics(12)$q$, 'Only 7, 30, 90 or 365 days', '%7, 30, 90 or 365%');
select test_helpers.expect(jsonb_array_length(public.university_analytics(365) -> 'trends' -> 'points') = 12
  and public.university_analytics(365) -> 'trends' ->> 'bucket' = 'month', 'A year shows 12 monthly points');
select test_helpers.reset_actor();

-- Staff get university analytics only with a grant.
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select set_config('test.g', public.admin_grant_permission('a1000000-0000-0000-0000-000000000003',
  'analytics.view_university', now() + interval '30 days', 'Dining wants campus trends')::text, false);
select test_helpers.act_as('a1000000-0000-0000-0000-000000000003');
select test_helpers.expect(public.university_analytics(7) ? 'active_users', 'Staff with a grant see university analytics');
select test_helpers.expect(exists (select 1 from public.admin_event_list()), 'Staff with the analytics grant see the event list (counts only)');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select public.admin_revoke_permission(current_setting('test.g')::uuid, 'Project finished');
select test_helpers.reset_actor();
select test_helpers.denied('a1000000-0000-0000-0000-000000000003', $q$select public.university_analytics(7)$q$,
  'Staff lose university analytics when the grant is revoked');
select test_helpers.expect(test_helpers.notified('a1000000-0000-0000-0000-000000000003', 'New permission:%')
  and test_helpers.notified('a1000000-0000-0000-0000-000000000003', 'Permission removed:%'),
  'The member is told about grants and removals');
select test_helpers.expect(test_helpers.audited('permission.granted', 'a1000000-0000-0000-0000-000000000003')
  and test_helpers.audited('permission.revoked', 'a1000000-0000-0000-0000-000000000003'),
  'Grants and removals are audited');

-- ---------------------------------------------------------------------------
-- Dashboard overview
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a1000000-0000-0000-0000-000000000001');
select test_helpers.expect(public.dashboard_overview() -> 'my_events' = 'null'::jsonb
  and public.dashboard_overview() -> 'queues' ->> 'pending_accounts' is null
  and (public.dashboard_overview() ->> 'is_university_admin')::boolean = false,
  'Students get no event or queue numbers');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000002');
select test_helpers.expect((public.dashboard_overview() -> 'my_events' ->> 'upcoming')::int = 1
  and public.dashboard_overview() -> 'queues' ->> 'pending_accounts' is null
  and public.dashboard_overview() -> 'queues' ->> 'yard_review' is null
  and (public.dashboard_overview() ->> 'university_analytics')::boolean,
  'Faculty see their own events and university analytics, not admin queues');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect((public.dashboard_overview() -> 'queues' ->> 'pending_accounts')::int = 1
  and (public.dashboard_overview() -> 'queues' ->> 'yard_review')::int = 0
  and (public.dashboard_overview() -> 'queues' ->> 'manual_check_ins')::int = 0,
  'Admins see the queue counts');
select test_helpers.reset_actor();
select test_helpers.denied('a1000000-0000-0000-0000-000000000009', $q$select public.dashboard_overview()$q$,
  'Pending accounts get no dashboard');

-- ---------------------------------------------------------------------------
-- Members and roles
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.admin_list_members('fay-a@')) = 1,
  'Admins search members by email');
select test_helpers.expect((select is_admin from public.admin_list_members('Ada')) and
  (select count(*) from public.admin_list_members(null, null, null, true)) = 1, 'Admins filter to admins');
select test_helpers.expect((select verification_status from public.admin_list_members(null, null, null, false, 1)) = 'pending',
  'Pending accounts are listed first');
select test_helpers.expect((public.admin_member('a1000000-0000-0000-0000-000000000004') -> 'counts' ->> 'check_ins')::int = 1,
  'Member details include activity counts');
select test_helpers.expect_error($q$select public.admin_member('a1000000-0000-0000-0000-000000000008')$q$,
  'Admins can''t open a member of another school', '%not found%');

-- Appointing admins
select test_helpers.expect_error($q$select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000001', true, 'Student helper')$q$,
  'Students can''t be University Admins', '%Faculty or Staff%');
select test_helpers.expect_error($q$select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000009', true, 'Not verified')$q$,
  'Pending accounts can''t be University Admins', '%verified%');
select test_helpers.expect_error($q$select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000010', true, '')$q$,
  'A reason is required', '%reason%');
select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000010', true, 'New department chair admin');
select test_helpers.expect_error($q$select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000010', true, 'Again')$q$,
  'Appointing twice is refused', '%already%');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000010');
select test_helpers.expect(test_helpers.has_perm('users.manage') and test_helpers.has_perm('audit_log.view'),
  'A new admin gets admin permissions');
select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000010', false, 'Stepping down');
select test_helpers.expect(not test_helpers.has_perm('users.manage'), 'A removed admin loses admin permissions');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000007', false, 'Leaving')$q$,
  'The last admin can''t be removed', '%at least one%');
select test_helpers.expect_error($q$update public.university_admins set revoked_at = now(), revoked_by = auth.uid()
  where user_id = 'a1000000-0000-0000-0000-000000000007'$q$,
  'The last admin can''t be removed with a direct update either', '%at least one%');
select test_helpers.expect_error($q$insert into public.university_admins (university_id, user_id, granted_by)
  values (current_setting('test.csu')::uuid, 'a1000000-0000-0000-0000-000000000011', auth.uid())$q$,
  'Direct inserts follow the Faculty/Staff rule', '%Faculty or Staff%');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.notified('a1000000-0000-0000-0000-000000000010', 'You''re now a University Admin')
  and test_helpers.audited('admin.appointed', 'a1000000-0000-0000-0000-000000000010')
  and test_helpers.audited('admin.removed', 'a1000000-0000-0000-0000-000000000010'),
  'Admin changes are audited and the member is told');

-- Grants
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000002', 'users.manage', null, 'Help out')$q$,
  'Non-grantable permissions are refused', '%can''t be granted%');
select test_helpers.expect_error($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000002', 'analytics.view_university', null, 'Already')$q$,
  'Granting what the role already has is refused', '%account type%');
select test_helpers.expect_error($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000007', 'events.manage_any', null, 'Self')$q$,
  'Admins can''t grant to themselves', '%yourself%');
select test_helpers.expect_error($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000009', 'events.manage_any', null, 'Pending')$q$,
  'Pending accounts can''t get grants', '%verified%');
select test_helpers.expect_error($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000002', 'events.manage_any', now() - interval '1 day', 'Past')$q$,
  'End dates must be in the future', '%end date%');
select public.admin_grant_permission('a1000000-0000-0000-0000-000000000002', 'applications.review_active_member', null, 'Student Affairs reviewer');
select test_helpers.expect_error($q$select public.admin_grant_permission('a1000000-0000-0000-0000-000000000002', 'applications.review_active_member', null, 'Twice')$q$,
  'Duplicate grants are refused', '%already has%');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000002');
select test_helpers.expect(test_helpers.has_perm('applications.review_active_member'),
  'Faculty with a grant can review Active Member applications');
select test_helpers.expect((public.dashboard_overview() -> 'queues' ->> 'active_member_applications')::int = 0,
  'The granted queue shows on their dashboard');
select test_helpers.reset_actor();
select test_helpers.denied('a1000000-0000-0000-0000-000000000008',
  format($q$select public.admin_revoke_permission(%L, 'Nope')$q$,
         (select id from public.user_permission_grants where user_id = 'a1000000-0000-0000-0000-000000000002' and revoked_at is null)),
  'Another school''s admin can''t revoke grants here');

-- Account type and verification
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.admin_change_account_type('a1000000-0000-0000-0000-000000000001', 'faculty', 'Promote')$q$,
  'Students can''t be switched to Faculty', '%Faculty and Staff%');
select test_helpers.expect_error($q$select public.admin_change_account_type('a1000000-0000-0000-0000-000000000007', 'faculty', 'Self')$q$,
  'Admins can''t change their own account type', '%own%');
select public.admin_change_account_type('a1000000-0000-0000-0000-000000000010', 'staff', 'Moved to Facilities');
select test_helpers.reset_actor();
select test_helpers.expect((select account_type from public.profiles where id = 'a1000000-0000-0000-0000-000000000010') = 'staff'
  and test_helpers.audited('account.type_changed', 'a1000000-0000-0000-0000-000000000010')
  and test_helpers.audited('profile.privileged_change', 'a1000000-0000-0000-0000-000000000010'),
  'Faculty -> Staff is applied and audited');

select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select set_config('test.g2', public.admin_grant_permission('a1000000-0000-0000-0000-000000000011',
  'applications.review_active_member', null, 'Helps review applications')::text, false);
select public.admin_set_verification('a1000000-0000-0000-0000-000000000011', false, 'Repeated harassment reports');
-- Migration 4500: revoking still works once the member is no longer verified.
select public.admin_revoke_permission(current_setting('test.g2')::uuid, 'Verification removed');
select test_helpers.expect((select revoked_at is not null from public.user_permission_grants
  where id = current_setting('test.g2')::uuid), 'A grant can be revoked after verification is removed');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000011');
select test_helpers.expect((select count(*) from public.my_permissions()) = 0,
  'A member whose verification was removed has no permissions');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.admin_set_verification('a1000000-0000-0000-0000-000000000011', false, 'Again')$q$,
  'Removing twice is refused', '%Only verified%');
select public.admin_set_verification('a1000000-0000-0000-0000-000000000011', true, 'Appeal accepted');
select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000002', true, 'Second admin');
select test_helpers.expect_error($q$select public.admin_set_verification('a1000000-0000-0000-0000-000000000002', false, 'Admin')$q$,
  'Admins must lose the admin role before their verification', '%Admin role first%');
select public.admin_set_university_admin('a1000000-0000-0000-0000-000000000002', false, 'Done');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.status('a1000000-0000-0000-0000-000000000011') = 'verified'
  and test_helpers.audited('account.verification_removed', 'a1000000-0000-0000-0000-000000000011')
  and test_helpers.audited('account.verification_restored', 'a1000000-0000-0000-0000-000000000011'),
  'Verification removal and restore are applied and audited');

-- ---------------------------------------------------------------------------
-- University settings (RLS writes, validated and audited by triggers)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a1000000-0000-0000-0000-000000000002');
update public.universities set name = 'Hacked' where id = current_setting('test.csu')::uuid;
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect((select name from public.universities where id = current_setting('test.csu')::uuid) = 'Central State University',
  'Faculty can''t change university settings');
select test_helpers.expect_error($q$update public.universities set timezone = 'Mars/Base' where id = current_setting('test.csu')::uuid$q$,
  'Unknown time zones are refused', '%time zone%');
select test_helpers.expect_error($q$update public.universities set is_active = false where id = current_setting('test.csu')::uuid$q$,
  'Admins can''t turn their university off', '%Only Get Active%');
update public.universities set short_name = ' CSU ', latitude = 39.7170, longitude = -83.8790, yard_boundary_m = 1600
where id = current_setting('test.csu')::uuid;
select test_helpers.expect((select short_name from public.universities where id = current_setting('test.csu')::uuid) = 'CSU',
  'Text settings are trimmed');
select test_helpers.expect_error($q$update public.university_email_rules set example = 'jdoe@gmail.com'
  where university_id = current_setting('test.csu')::uuid and account_type = 'faculty'$q$,
  'Examples must fit the rule', '%example%');
select test_helpers.expect_error($q$delete from public.university_email_rules
  where university_id = current_setting('test.csu')::uuid and account_type = 'student'$q$,
  'The last Student rule can''t be removed', '%Student email rule%');
insert into public.university_email_rules (university_id, account_type, domain, required_local_suffix, example)
values (current_setting('test.csu')::uuid, 'student', 'students.centralstate.edu', null, 'jdoe@students.centralstate.edu');
update public.university_organization_limits set max_officers_per_organization = 7
where university_id = current_setting('test.csu')::uuid;
select test_helpers.expect(exists (select 1 from public.admin_audit_log('university') where action = 'university.settings_changed'
    and metadata -> 'changes' ? 'yard_boundary_m')
  and exists (select 1 from public.admin_audit_log('university') where action = 'university.email_rule_added')
  and exists (select 1 from public.admin_audit_log('organization') where action = 'organization.limits_changed'),
  'Settings, email rule and limit changes are audited');
select test_helpers.expect(not exists (select 1 from public.admin_audit_log('university') where action not like 'university.%'),
  'The audit log filters by category');
select test_helpers.expect((select subject_name from public.admin_audit_log('admin') limit 1) = 'Fay Faculty'
  and (select actor_name from public.admin_audit_log('admin') limit 1) = 'Ada Admin',
  'Audit rows name the actor and the member');
select test_helpers.expect((select count(*) from public.admin_audit_log(null, (select max(id) from public.audit_log), 2)) = 2,
  'The audit log pages backwards');
select test_helpers.expect_error($q$select public.admin_audit_log('drop table')$q$, 'Bad categories are refused', '%Unknown category%');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Event list and attendance corrections
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a1000000-0000-0000-0000-000000000002');
select test_helpers.expect((select count(*) from public.admin_event_list('upcoming')) = 2
  and (select check_ins from public.admin_event_list('past') where id = 'a1e00000-0000-0000-0000-000000000001') = 2,
  'Faculty see every event with counts only');
select test_helpers.expect_error($q$select public.reinstate_attendance('a1a00000-0000-0000-0000-000000000001', 'Host')$q$,
  'The event host can''t change attendance');
select test_helpers.act_as('a1000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.admin_event_list('past', 'lecture')) = 1, 'Admins search events');
select test_helpers.expect_error($q$select public.reinstate_attendance('a1a00000-0000-0000-0000-000000000001', 'Nothing to undo')$q$,
  'Only removed check-ins can be restored', '%Only removed%');
select public.revoke_attendance('a1a00000-0000-0000-0000-000000000001', 'Looked like a shared phone');
select test_helpers.expect((select removed_check_ins from public.admin_event_list('past') where id = 'a1e00000-0000-0000-0000-000000000001') = 1,
  'Removed check-ins are counted');
select public.reinstate_attendance('a1a00000-0000-0000-0000-000000000001', 'Confirmed with the host, it was a real check-in');
select test_helpers.expect((select count(*) from public.attendance_corrections('a1e00000-0000-0000-0000-000000000001')) = 2
  and (select action from public.attendance_corrections('a1e00000-0000-0000-0000-000000000001') limit 1) = 'attendance.reinstated',
  'Corrections list removal and restore, newest first');
select test_helpers.reset_actor();
select test_helpers.expect((select status::text from public.event_attendance where id = 'a1a00000-0000-0000-0000-000000000001') = 'verified'
  and (select revoked_at is null and reviewed_by = 'a1000000-0000-0000-0000-000000000007'
       from public.event_attendance where id = 'a1a00000-0000-0000-0000-000000000001'),
  'The check-in is verified again and records who restored it');
select test_helpers.expect(test_helpers.notified('a1000000-0000-0000-0000-000000000001', 'Check-in restored:%'),
  'The member is told their check-in was restored');

-- ---------------------------------------------------------------------------
-- Account deletion removes activity days
-- ---------------------------------------------------------------------------
delete from auth.users where id = 'a1000000-0000-0000-0000-000000000001';
select test_helpers.expect(not exists (select 1 from private.member_activity_days
                                       where user_id = 'a1000000-0000-0000-0000-000000000001'),
  'Deleting an account removes its activity days');

rollback;
