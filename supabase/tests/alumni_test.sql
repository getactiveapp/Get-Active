-- 4600-4800: Phase 11 Alumni / Active Alum (alumni profiles, Alumni Network, Active Alum
-- memberships, alumni events, Alumni hub, alumni engagement analytics). RBAC denials for every role.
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

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);
insert into public.universities (slug, name, timezone, latitude, longitude)
values ('other-al', 'Other Alumni University', 'America/Chicago', 40.0, -83.0);
select set_config('test.other', (select id::text from public.universities where slug = 'other-al'), false);

-- 01 Stu student, 02 Fay faculty, 03 Sam staff, 04 Mo Active Member, 05 Al alumni 2015,
-- 06 Ari alumni 2015, 07 Ada staff + University Admin, 08 Olga alumni at another school,
-- 09 Amy pending alumni 2012, 10 Bob alumni 2015
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000001', 'stu-al.csu@centralstate.edu', '{"account_type":"student","display_name":"Stu Student","graduation_year":2027}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000002', 'fay-al@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000003', 'sam-al@centralstate.edu', '{"account_type":"staff","display_name":"Sam Staff","job_title":"Dining"}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000004', 'mo-al.csu@centralstate.edu', '{"account_type":"student","display_name":"Mo Member"}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000005', 'al-al@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000006', 'ari-al@example.com', '{"account_type":"alumni","display_name":"Ari Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000007', 'ada-al@centralstate.edu', '{"account_type":"staff","display_name":"Ada Admin","job_title":"Dean"}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000008', 'olga-al@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2015,'university_id', current_setting('test.other')), true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000009', 'amy-al@example.com', '{"account_type":"alumni","display_name":"Amy Pending","graduation_year":2012}', true);
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000010', 'bob-al@example.com', '{"account_type":"alumni","display_name":"Bob Alumni","graduation_year":2015}', true);
update public.profiles set account_type = 'active_member' where id = 'a2000000-0000-0000-0000-000000000004';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = 'a2000000-0000-0000-0000-000000000004'; -- 5400: paid
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like 'a2000000-0000-0000-0000-0000000000%' and id <> 'a2000000-0000-0000-0000-000000000009';
update public.profiles set verification_status = 'pending', verified_at = null where id = 'a2000000-0000-0000-0000-000000000009';
insert into public.university_admins (university_id, user_id) values (current_setting('test.csu')::uuid, 'a2000000-0000-0000-0000-000000000007');

-- ---------------------------------------------------------------------------
-- Alumni profiles (4600)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a2000000-0000-0000-0000-000000000005');
insert into public.alumni_profiles (user_id, university_id, degree, major, current_city, industry, employer, position, show_in_network)
values ('a2000000-0000-0000-0000-000000000006', current_setting('test.other')::uuid, ' B.S. ', 'Computer Science', 'Columbus, OH', 'technology', 'Acme', '  Engineer ', true);
select test_helpers.expect((select user_id = 'a2000000-0000-0000-0000-000000000005' and university_id = current_setting('test.csu')::uuid
  and degree = 'B.S.' and position = 'Engineer' from public.alumni_profiles where user_id = 'a2000000-0000-0000-0000-000000000005'),
  'An alumni profile always belongs to the signed-in member at their own school, trimmed');
select test_helpers.expect_error($$update public.alumni_profiles set user_id = 'a2000000-0000-0000-0000-000000000006'$$,
  'The owner of an alumni profile can''t be changed');
select test_helpers.expect_error($$update public.alumni_profiles set industry = 'astrology'$$, 'Industry must be one of the list');
select test_helpers.reset_actor();
select test_helpers.denied('a2000000-0000-0000-0000-000000000001', $$insert into public.alumni_profiles (user_id, university_id) values ('a2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000')$$,
  'Students can''t create an alumni profile');
select test_helpers.denied('a2000000-0000-0000-0000-000000000002', $$insert into public.alumni_profiles (user_id, university_id) values ('a2000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000')$$,
  'Faculty can''t create an alumni profile');
select test_helpers.denied(null, $$insert into public.alumni_profiles (user_id, university_id) values ('a2000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000')$$,
  'Signed-out visitors can''t create an alumni profile');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000006');
insert into public.alumni_profiles (user_id, university_id, major, industry, employer, show_in_network)
values ('a2000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, 'Biology', 'healthcare', 'City Hospital', false);
select test_helpers.expect((select count(*) from public.alumni_profiles) = 1, 'Members only read their own alumni profile');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000010');
insert into public.alumni_profiles (user_id, university_id, major, industry, show_in_network)
values ('a2000000-0000-0000-0000-000000000010', current_setting('test.csu')::uuid, 'History', 'education', true);
select test_helpers.act_as('a2000000-0000-0000-0000-000000000009');
insert into public.alumni_profiles (user_id, university_id, major, show_in_network)
values ('a2000000-0000-0000-0000-000000000009', current_setting('test.csu')::uuid, 'Music', true);
select test_helpers.act_as('a2000000-0000-0000-0000-000000000008');
insert into public.alumni_profiles (user_id, university_id, major, show_in_network)
values ('a2000000-0000-0000-0000-000000000008', current_setting('test.other')::uuid, 'Physics', true);
select test_helpers.act_as('a2000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.alumni_profiles) = 4, 'University Admins read alumni profiles at their school only');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Alumni Network (4600)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a2000000-0000-0000-0000-000000000005');
select test_helpers.expect((select array_agg(display_name order by display_name) from public.alumni_network()) = array['Al Alumni', 'Bob Alumni'],
  'The network shows only opted-in, verified alumni of the same school (not pending, hidden or other schools)');
select test_helpers.expect((select bool_and(is_me = (user_id = 'a2000000-0000-0000-0000-000000000005')) and max(total_count) = 2 from public.alumni_network()),
  'The network marks the caller and returns the total');
select test_helpers.expect((select count(*) from public.alumni_network(p_industry => 'education')) = 1, 'The network filters by industry');
select test_helpers.expect((select count(*) from public.alumni_network(p_class_year => 2012::smallint)) = 0, 'The network filters by class year');
select test_helpers.expect((select count(*) from public.alumni_network(p_search => 'acme')) = 1, 'The network searches employer');
select test_helpers.expect((select count(*) from public.alumni_network(p_search => '%')) = 2, 'Wildcards in search are ignored');
select test_helpers.reset_actor();
select test_helpers.denied('a2000000-0000-0000-0000-000000000001', 'select * from public.alumni_network()', 'Students can''t browse the Alumni Network');
select test_helpers.denied('a2000000-0000-0000-0000-000000000002', 'select * from public.alumni_network()', 'Faculty can''t browse the Alumni Network');
select test_helpers.denied('a2000000-0000-0000-0000-000000000004', 'select * from public.alumni_network()', 'Active Members can''t browse the Alumni Network');
select test_helpers.denied('a2000000-0000-0000-0000-000000000009', 'select * from public.alumni_network()', 'Pending alumni can''t browse the Alumni Network');
select test_helpers.denied(null, 'select * from public.alumni_network()', 'Signed-out visitors can''t browse the Alumni Network');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.alumni_network()) = 2, 'University Admins can browse their school''s network');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000008');
select test_helpers.expect((select array_agg(display_name) from public.alumni_network()) = array['Olga Other'],
  'Alumni at another school only see their own school''s network');
select test_helpers.reset_actor();
insert into public.user_blocks (blocker_id, blocked_id, university_id)
values ('a2000000-0000-0000-0000-000000000010', 'a2000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid);
select test_helpers.act_as('a2000000-0000-0000-0000-000000000005');
select test_helpers.expect((select count(*) from public.alumni_network() where display_name = 'Bob Alumni') = 0, 'A member who blocked you is hidden from the network');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000010');
select test_helpers.expect((select count(*) from public.alumni_network() where display_name = 'Al Alumni') = 0, 'A member you blocked is hidden from the network');
select test_helpers.reset_actor();
delete from public.user_blocks where blocker_id = 'a2000000-0000-0000-0000-000000000010';

-- ---------------------------------------------------------------------------
-- Active Alum memberships (4700)
-- ---------------------------------------------------------------------------
select test_helpers.denied('a2000000-0000-0000-0000-000000000005', $$insert into public.alumni_memberships (user_id, university_id, source) values ('a2000000-0000-0000-0000-000000000005', (select university_id from public.profiles where id = 'a2000000-0000-0000-0000-000000000005'), 'complimentary')$$,
  'Members can''t write their own membership');
select test_helpers.denied('a2000000-0000-0000-0000-000000000005', $$update public.alumni_memberships set status = 'active'$$, 'Members can''t update memberships');
select test_helpers.denied('a2000000-0000-0000-0000-000000000002', $$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', true, null, 'Alumni board')$$,
  'Faculty can''t grant Active Alum');
select test_helpers.denied('a2000000-0000-0000-0000-000000000005', $$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', true, null, 'Alumni board')$$,
  'Alumni can''t grant Active Alum');
select test_helpers.denied(null, $$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', true, null, 'Alumni board')$$,
  'Signed-out visitors can''t grant Active Alum');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', true, null, 'x')$$, 'Granting needs a reason');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', true, now() - interval '1 day', 'Alumni board')$$, 'An end date must be in the future');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000001', true, null, 'Alumni board')$$, 'Students can''t be Active Alum', '%verified Alumni%');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000009', true, null, 'Alumni board')$$, 'Pending alumni can''t be Active Alum', '%verified Alumni%');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000008', true, null, 'Alumni board')$$, 'Admins can''t grant at another school', '%not found%');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000007', true, null, 'Alumni board')$$, 'Admins can''t change their own membership', '%own%');
select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', true, now() + interval '30 days', 'Alumni association president');
select test_helpers.reset_actor();
select test_helpers.expect((select account_type = 'active_alum' from public.profiles where id = 'a2000000-0000-0000-0000-000000000006'), 'A complimentary membership makes the member Active Alum');
select test_helpers.expect(test_helpers.notified('a2000000-0000-0000-0000-000000000006', 'You''re now an Active Alum'), 'The member is told they are an Active Alum');
select test_helpers.expect(test_helpers.audited('alumni.membership_granted', 'a2000000-0000-0000-0000-000000000006') and test_helpers.audited('account.active_alum_started', 'a2000000-0000-0000-0000-000000000006'),
  'Granting Active Alum is audited');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000006');
select test_helpers.expect(test_helpers.has_perm('events.create') and test_helpers.has_perm('posts.create'), 'Active Alum get creator permissions');
select test_helpers.expect((select count(*) from public.alumni_memberships) = 1, 'Members can read their own membership');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000005');
select test_helpers.expect((select count(*) from public.alumni_memberships) = 0, 'Members can''t read other members'' memberships');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', true, null, 'Again')$$, 'A second membership can''t be granted', '%already%');
select test_helpers.expect((select count(*) from public.admin_alumni_memberships()) = 1, 'Admins see current Active Alum memberships');
select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', false, null, 'Term ended');
select test_helpers.expect((select count(*) from public.admin_alumni_memberships()) = 0
  and (select count(*) from public.admin_alumni_memberships(true)) = 1, 'Ended memberships show only when asked');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', false, null, 'Again')$$, 'Ending needs a current complimentary membership');
select test_helpers.reset_actor();
select test_helpers.denied('a2000000-0000-0000-0000-000000000002', 'select * from public.admin_alumni_memberships()', 'Faculty can''t list memberships');
select test_helpers.expect((select account_type = 'alumni' from public.profiles where id = 'a2000000-0000-0000-0000-000000000006'), 'Ending the membership makes the member Alumni again');
select test_helpers.expect(test_helpers.notified('a2000000-0000-0000-0000-000000000006', 'Your Active Alum membership ended'), 'The member is told the membership ended');
select test_helpers.expect(test_helpers.audited('alumni.membership_ended', 'a2000000-0000-0000-0000-000000000006') and test_helpers.audited('account.active_alum_ended', 'a2000000-0000-0000-0000-000000000006'),
  'Ending Active Alum is audited');

-- A paid membership (written by the payment webhook with the service role) can't be ended by an admin.
select test_helpers.act_as_service();
insert into public.alumni_memberships (user_id, university_id, source, provider_ref, ends_at)
values ('a2000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, 'stripe', 'sub_test_1', now() + interval '30 days');
select test_helpers.reset_actor();
select test_helpers.expect((select account_type = 'active_alum' from public.profiles where id = 'a2000000-0000-0000-0000-000000000006'), 'A paid membership makes the member Active Alum');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($$select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000006', false, null, 'Stop')$$, 'Admins can''t end a paid membership', '%paid%');
select test_helpers.reset_actor();
select test_helpers.expect_error($$insert into public.alumni_memberships (user_id, university_id, source) values ('a2000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid, 'stripe')$$,
  'Provider memberships need a provider reference');
select test_helpers.expect_error($$insert into public.alumni_memberships (user_id, university_id, source) values ('a2000000-0000-0000-0000-000000000005', current_setting('test.other')::uuid, 'complimentary')$$,
  'Memberships stay at the member''s school');
-- Expiry (hourly job): a membership past its end date ends and the member goes back to Alumni.
update public.alumni_memberships set starts_at = now() - interval '40 days', ends_at = now() - interval '1 hour'
where provider_ref = 'sub_test_1';
update public.profiles set account_type = 'active_alum' where id = 'a2000000-0000-0000-0000-000000000005';
select test_helpers.expect(private.expire_alumni_memberships() = 1, 'The expiry job fixes accounts without a current membership');
select test_helpers.expect((select status = 'expired' from public.alumni_memberships where provider_ref = 'sub_test_1'), 'Memberships past their end date are marked expired');
select test_helpers.expect((select bool_and(account_type = 'alumni') from public.profiles where id in ('a2000000-0000-0000-0000-000000000005', 'a2000000-0000-0000-0000-000000000006')),
  'Members without a current membership are Alumni');

-- ---------------------------------------------------------------------------
-- Alumni events (4800)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a2000000-0000-0000-0000-000000000002');
insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at,
                           location_name, location_address, description, status, alumni_event, reunion_class_year)
values ('a2e00000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(), 'Class of 2015 reunion', 'community',
        now() + interval '5 days', now() + interval '5 days 3 hours', 'Alumni Hall', '1 University Way, Wilberforce, OH',
        'Ten-year reunion.', 'published', true, 2015),
       ('a2e00000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, auth.uid(), 'Regular lecture', 'academics',
        now() + interval '4 days', now() + interval '4 days 1 hour', 'Hall A', '1 University Way, Wilberforce, OH',
        'Not an alumni event.', 'published', false, null);
select test_helpers.expect_error($$update public.events set reunion_class_year = 2014, alumni_event = false where id = 'a2e00000-0000-0000-0000-000000000001'$$,
  'A reunion year needs an alumni event');
select test_helpers.expect_error($$update public.events set reunion_class_year = 2100 where id = 'a2e00000-0000-0000-0000-000000000001'$$,
  'A reunion class year can''t be in the future');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name, location_address, description, status, alumni_event)
  values (current_setting('test.csu')::uuid, auth.uid(), 'Member alumni night', 'community', now() + interval '2 days', now() + interval '2 days 1 hour', 'Club', '1 University Way, Wilberforce, OH', 'Alumni night at the club house.', 'published', true)$$,
  'Active Member events can''t be alumni events', '%school events%');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000005');
select test_helpers.expect(exists (select 1 from public.events where id = 'a2e00000-0000-0000-0000-000000000001'), 'Alumni can see alumni events');

-- ---------------------------------------------------------------------------
-- Alumni hub (4800)
-- ---------------------------------------------------------------------------
select set_config('test.hub', public.alumni_hub()::text, false);
select test_helpers.expect((current_setting('test.hub')::jsonb -> 'upcoming_events' -> 0 ->> 'title') = 'Class of 2015 reunion'
  and jsonb_array_length(current_setting('test.hub')::jsonb -> 'upcoming_events') = 1,
  'The hub lists upcoming alumni events only');
select test_helpers.expect((current_setting('test.hub')::jsonb -> 'upcoming_events' -> 0 ->> 'my_class')::boolean, 'The hub marks reunions for your class');
select test_helpers.expect((current_setting('test.hub')::jsonb ->> 'network_count')::int = 2
  and (current_setting('test.hub')::jsonb ->> 'classmates_in_network')::int = 1
  and (current_setting('test.hub')::jsonb ->> 'in_network')::boolean, 'The hub counts the network and your classmates in it');
select test_helpers.expect(current_setting('test.hub')::jsonb -> 'membership' = 'null'::jsonb, 'The hub shows no membership for regular Alumni');
select test_helpers.reset_actor();
select test_helpers.denied('a2000000-0000-0000-0000-000000000001', 'select public.alumni_hub()', 'Students can''t open the Alumni hub');
select test_helpers.denied('a2000000-0000-0000-0000-000000000009', 'select public.alumni_hub()', 'Pending alumni can''t open the Alumni hub');
select test_helpers.denied(null, 'select public.alumni_hub()', 'Signed-out visitors can''t open the Alumni hub');

-- ---------------------------------------------------------------------------
-- Alumni engagement analytics (4800)
-- ---------------------------------------------------------------------------
insert into public.event_registrations (event_id, user_id, university_id) values
  ('a2e00000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid),
  ('a2e00000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000010', current_setting('test.csu')::uuid);
select test_helpers.act_as('a2000000-0000-0000-0000-000000000002');
select set_config('test.an', public.alumni_engagement_analytics(30)::text, false);
select test_helpers.expect((current_setting('test.an')::jsonb ->> 'alumni')::int = 3
  and (current_setting('test.an')::jsonb ->> 'awaiting_verification')::int = 1
  and (current_setting('test.an')::jsonb ->> 'in_network')::int = 2
  and (current_setting('test.an')::jsonb ->> 'alumni_registrations')::int = 2
  and (current_setting('test.an')::jsonb ->> 'alumni_events')::int = 1, 'Faculty see alumni engagement totals');
select test_helpers.expect(current_setting('test.an')::jsonb -> 'by_decade' = '[]'::jsonb
  and (current_setting('test.an')::jsonb ->> 'by_decade_small_groups')::int = 3, 'Class decades with fewer than 5 members are grouped');
select test_helpers.expect(position('Al Alumni' in current_setting('test.an')) = 0 and position('al-al@' in current_setting('test.an')) = 0,
  'Alumni analytics contain no names or emails');
select test_helpers.expect_error('select public.alumni_engagement_analytics(12)', 'Analytics periods are 7, 30, 90 or 365 days');
select test_helpers.reset_actor();
select test_helpers.denied('a2000000-0000-0000-0000-000000000003', 'select public.alumni_engagement_analytics(30)', 'Staff without access can''t see alumni analytics');
select test_helpers.denied('a2000000-0000-0000-0000-000000000005', 'select public.alumni_engagement_analytics(30)', 'Alumni can''t see alumni analytics');
select test_helpers.denied(null, 'select public.alumni_engagement_analytics(30)', 'Signed-out visitors can''t see alumni analytics');

-- ---------------------------------------------------------------------------
-- Account deletion
-- ---------------------------------------------------------------------------
-- An admin who granted and ended a membership can delete their account together with the member
-- (4900: the granted_by / ended_by set-null used to trip the membership trigger).
select test_helpers.sign_up('a2000000-0000-0000-0000-000000000011', 'ed-al@centralstate.edu', '{"account_type":"staff","display_name":"Ed Admin","job_title":"Registrar"}', true);
update public.profiles set verification_status = 'verified', verified_at = now() where id = 'a2000000-0000-0000-0000-000000000011';
insert into public.university_admins (university_id, user_id) values (current_setting('test.csu')::uuid, 'a2000000-0000-0000-0000-000000000011');
select test_helpers.act_as('a2000000-0000-0000-0000-000000000011');
select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000005', true, null, 'Reunion chair');
select public.admin_set_active_alum('a2000000-0000-0000-0000-000000000005', false, null, 'Reunion over');
select test_helpers.reset_actor();
delete from public.university_admins where user_id = 'a2000000-0000-0000-0000-000000000011';
-- Both accounts deleted in one statement (as an account cleanup would): the cascade must not trip
-- the membership trigger.
delete from auth.users where id in ('a2000000-0000-0000-0000-000000000011', 'a2000000-0000-0000-0000-000000000005');
select test_helpers.expect(not exists (select 1 from public.alumni_memberships where user_id = 'a2000000-0000-0000-0000-000000000005'),
  'Deleting the granting admin and the member together removes the membership');
delete from auth.users where id = 'a2000000-0000-0000-0000-000000000010';
select test_helpers.expect(not exists (select 1 from public.alumni_profiles where user_id = 'a2000000-0000-0000-0000-000000000010'), 'Deleting an account removes its alumni profile');

rollback;
