-- 2400-2700: organizations, officers, followers, org events, posts, creator analytics.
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

-- 1 Ana student, 2 Fay faculty, 3 Adam (University Admin), 4 Al alumni, 5 Mo (student → Active Member
-- by application), 6 Olga (admin at another university), 7 Ty Active Member (officer), 8 Sam staff
select test_helpers.sign_up('80000000-0000-0000-0000-000000000001', 'ana8.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ana Student"}', true);
select test_helpers.sign_up('80000000-0000-0000-0000-000000000002', 'fay8@centralstate.edu',
  '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('80000000-0000-0000-0000-000000000003', 'adam8.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('80000000-0000-0000-0000-000000000004', 'al8@example.com',
  '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('80000000-0000-0000-0000-000000000005', 'mo8.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Mo Promoter"}', true);
select test_helpers.sign_up('80000000-0000-0000-0000-000000000006', 'olga8@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2010,'university_id', current_setting('test.other')), true);
select test_helpers.sign_up('80000000-0000-0000-0000-000000000007', 'ty8.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ty Officer"}', true);
select test_helpers.sign_up('80000000-0000-0000-0000-000000000008', 'sam8@centralstate.edu',
  '{"account_type":"staff","display_name":"Sam Staff","job_title":"Dining"}', true);
update public.profiles set account_type = 'active_member' where id = '80000000-0000-0000-0000-000000000007';
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '80000000-0000-0000-0000-00000000000%';
update public.profiles set username = 'ty_officer' where id = '80000000-0000-0000-0000-000000000007';
update public.profiles set username = 'ana_s' where id = '80000000-0000-0000-0000-000000000001';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, '80000000-0000-0000-0000-000000000003'),
  (current_setting('test.other')::uuid, '80000000-0000-0000-0000-000000000006');

-- ---------------------------------------------------------------------------
-- An approved Active Member application creates the first organization
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
insert into public.active_member_applications (applicant_id, university_id, organization_name,
  organization_category, applicant_role_title, description, contact_email)
values ('80000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid, 'Marauder Step Team',
  'Dance team', 'Captain', 'We perform at games and host step shows on the Yard.', 'step@example.com');
select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
select public.review_active_member_application(
  (select id from public.active_member_applications where applicant_id = '80000000-0000-0000-0000-000000000005'), true);
select test_helpers.reset_actor();
select set_config('test.org', (select id::text from public.organizations where owner_id = '80000000-0000-0000-0000-000000000005'), false);
select test_helpers.expect(
  (select name = 'Marauder Step Team' and category = 'sports_recreation' and kind = 'member'
          and status = 'active' and contact_email = 'step@example.com'
   from public.organizations where id = current_setting('test.org')::uuid),
  'Approval creates the organization from the application (name, category, contact)');
select test_helpers.expect(
  (select role = 'owner' from public.organization_members
   where organization_id = current_setting('test.org')::uuid and user_id = '80000000-0000-0000-0000-000000000005'),
  'The applicant owns the new organization');

-- ---------------------------------------------------------------------------
-- Who can create organizations
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.csu')::uuid, auth.uid(), 'Ana Club', 'other')$q$,
  'Students cannot create organizations', '%row-level security%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.csu')::uuid, auth.uid(), 'Fay Club', 'other')$q$,
  'Faculty cannot create organizations (spec: Active Member organization profiles)', '%row-level security%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.csu')::uuid, auth.uid(), 'Al Club', 'other')$q$,
  'Alumni cannot create organizations', '%row-level security%');
select test_helpers.act_as_anon();
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.csu')::uuid, '80000000-0000-0000-0000-000000000005', 'Anon Club', 'other')$q$,
  'Signed-out visitors cannot create organizations');

select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
insert into public.organizations (id, university_id, owner_id, name, category, description, follower_count, status, kind)
values ('0a000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, '80000000-0000-0000-0000-000000000001',
        '  Mo   Events ', 'entertainment_promoter', 'Parties and shows.', 999, 'suspended', 'university');
select test_helpers.expect(
  (select owner_id = '80000000-0000-0000-0000-000000000005' and follower_count = 0 and status = 'active'
          and kind = 'member' and name = 'Mo Events'
   from public.organizations where id = '0a000000-0000-0000-0000-000000000002'),
  'Owner, follower count, status and audience are set by the server; the name is tidied');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.csu')::uuid, auth.uid(), 'mo events', 'other')$q$,
  'Organization names are unique per university (case-insensitive)', '%organizations_name_key%');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.other')::uuid, auth.uid(), 'Elsewhere', 'other')$q$,
  'Active Members cannot create organizations at another university', '%row-level security%');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category, website_url) values (current_setting('test.csu')::uuid, auth.uid(), 'Bad Link', 'other', 'http://example.com')$q$,
  'Website links must be https');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.csu')::uuid, auth.uid(), 'Bad Cat', 'mafia')$q$,
  'Category must be one of the known categories');
insert into public.organizations (university_id, owner_id, name, category) values
  (current_setting('test.csu')::uuid, auth.uid(), 'Mo Three', 'other'),
  (current_setting('test.csu')::uuid, auth.uid(), 'Mo Four', 'other'),
  (current_setting('test.csu')::uuid, auth.uid(), 'Mo Five', 'other');
select test_helpers.expect_error($q$insert into public.organizations (university_id, owner_id, name, category) values (current_setting('test.csu')::uuid, auth.uid(), 'Mo Six', 'other')$q$,
  'An owner can run at most 5 organizations', '%up to 5%');
delete from public.organizations where name in ('Mo Three', 'Mo Four', 'Mo Five');

select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
insert into public.organizations (id, university_id, owner_id, name, category)
values ('0a000000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, auth.uid(), 'Student Government Association', 'campus_office');
select test_helpers.expect(
  (select kind = 'university' from public.organizations where id = '0a000000-0000-0000-0000-000000000003'),
  'Organizations created by a University Admin are school organizations');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Officers
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$select public.add_organization_officer(current_setting('test.org')::uuid, 'ana_s')$q$,
  'Officers must be Active Members', '%approved Active Members%');
select test_helpers.expect_error($q$select public.add_organization_officer(current_setting('test.org')::uuid, 'nobody_here')$q$,
  'Unknown usernames are refused', '%No verified member%');
select test_helpers.expect_error($q$insert into public.organization_members (organization_id, user_id, role) values (current_setting('test.org')::uuid, '80000000-0000-0000-0000-000000000007', 'officer')$q$,
  'Officers cannot be inserted directly');
select public.add_organization_officer(current_setting('test.org')::uuid, '@ty_officer');
select test_helpers.expect_error($q$select public.add_organization_officer(current_setting('test.org')::uuid, 'ty_officer')$q$,
  'The same officer cannot be added twice', '%already manages%');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 from public.notifications where user_id = '80000000-0000-0000-0000-000000000007' and title = 'You’re an officer'),
  'New officers are told');
select test_helpers.expect(
  (select count(*) = 1 from public.audit_log where action = 'organization.officer_added'),
  'Adding an officer is audit logged');

select test_helpers.act_as('80000000-0000-0000-0000-000000000007');
select test_helpers.expect_error($q$select public.add_organization_officer(current_setting('test.org')::uuid, 'ana_s')$q$,
  'Officers cannot add officers', '%Only the organization''s owner%');
update public.organizations set description = 'Step shows, halftime and workshops.' where id = current_setting('test.org')::uuid;
select test_helpers.expect(
  (select description = 'Step shows, halftime and workshops.' from public.organizations where id = current_setting('test.org')::uuid),
  'Officers can edit the profile');
select test_helpers.expect_error($q$update public.organizations set owner_id = auth.uid() where id = current_setting('test.org')::uuid$q$,
  'Officers cannot take ownership', '%can''t be changed%');
select test_helpers.expect_error($q$update public.organizations set status = 'suspended', suspended_reason = 'x' where id = current_setting('test.org')::uuid$q$,
  'Only admins can suspend', '%Only University Admins%');
delete from public.organizations where id = current_setting('test.org')::uuid;
select test_helpers.expect((select count(*) = 1 from public.organizations where id = current_setting('test.org')::uuid),
  'Officers cannot delete the organization');
delete from public.organization_members where organization_id = current_setting('test.org')::uuid and role = 'owner';
select test_helpers.expect((select count(*) = 2 from public.organization_members where organization_id = current_setting('test.org')::uuid),
  'Officers cannot remove the owner');
select test_helpers.expect(
  (select array_agg(role order by role) = array['officer','owner'] from public.organization_officers(current_setting('test.org')::uuid)),
  'organization_officers lists the owner and officers');

select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
update public.organizations set description = 'hacked' where id = current_setting('test.org')::uuid;
select test_helpers.reset_actor();
select test_helpers.expect(
  (select description <> 'hacked' from public.organizations where id = current_setting('test.org')::uuid),
  'Students cannot edit organizations');

-- ---------------------------------------------------------------------------
-- Visibility and the alumni rule
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) = 3 from public.organizations), 'Students see the campus organizations');
select test_helpers.expect(
  (select count(*) = 1 from public.search_campus('step') where kind = 'organization'),
  'Campus search finds organizations');
select test_helpers.act_as('80000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select array_agg(name) = array['Student Government Association'] from public.organizations),
  'Alumni see only school organizations, not Active Member ones');
select test_helpers.expect(
  (select count(*) = 0 from public.search_campus('step') where kind = 'organization'),
  'Campus search hides Active Member organizations from alumni');
select test_helpers.expect_error($q$insert into public.organization_followers (organization_id, user_id) values (current_setting('test.org')::uuid, auth.uid())$q$,
  'Alumni cannot follow Active Member organizations', '%row-level security%');
insert into public.organization_followers (organization_id, user_id) values ('0a000000-0000-0000-0000-000000000003', auth.uid());
select test_helpers.act_as('80000000-0000-0000-0000-000000000006');
select test_helpers.expect((select count(*) = 0 from public.organizations), 'Other universities see nothing');
update public.organizations set description = 'other' where id = current_setting('test.org')::uuid;
select test_helpers.expect(
  (select count(*) = 0 from public.organization_officers(current_setting('test.org')::uuid)),
  'Officer lists are hidden from other universities');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select description <> 'other' from public.organizations where id = current_setting('test.org')::uuid),
  'Admins of another university cannot edit');

-- ---------------------------------------------------------------------------
-- Following
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
insert into public.organization_followers (organization_id, user_id) values (current_setting('test.org')::uuid, auth.uid());
select test_helpers.expect_error($q$insert into public.organization_followers (organization_id, user_id) values (current_setting('test.org')::uuid, '80000000-0000-0000-0000-000000000002')$q$,
  'Members cannot follow on someone else''s behalf', '%row-level security%');
select test_helpers.expect((select follower_count = 1 from public.organizations where id = current_setting('test.org')::uuid),
  'Following updates the follower count');
select test_helpers.expect(
  (select array_agg(name) = array['Marauder Step Team'] from public.search_organizations(p_following => true)),
  'The directory can list only organizations you follow');
select test_helpers.act_as('80000000-0000-0000-0000-000000000002');
insert into public.organization_followers (organization_id, user_id) values (current_setting('test.org')::uuid, auth.uid());
select test_helpers.expect((select count(*) = 1 from public.organization_followers), 'Members only see their own follows');
delete from public.organization_followers where organization_id = current_setting('test.org')::uuid;
select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
select test_helpers.expect((select count(*) = 0 from public.organization_followers),
  'Managers cannot list who follows them (counts only)');
select test_helpers.expect((select follower_count = 1 from public.organizations where id = current_setting('test.org')::uuid),
  'Unfollowing updates the count');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Organization events
-- ---------------------------------------------------------------------------
create function test_helpers.org_event(p_id uuid, p_actor uuid, p_org uuid, p_title text, p_status text default 'published')
returns void language plpgsql as $$
begin
  perform test_helpers.act_as(p_actor);
  insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at,
                             location_name, location_address, description, status, organization_id)
  values (p_id, current_setting('test.csu')::uuid, auth.uid(), p_title, 'arts',
          now() + interval '3 days', now() + interval '3 days 2 hours', 'Gym',
          '1 University Way, Wilberforce, OH', 'Organization event test.', p_status::public.event_status, p_org);
end $$;
grant execute on function test_helpers.org_event(uuid, uuid, uuid, text, text) to authenticated;

select test_helpers.org_event('e8000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000007',
  current_setting('test.org')::uuid, 'Step Show');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select host_name = 'Marauder Step Team' and host_kind = 'member' from public.events where id = 'e8000000-0000-0000-0000-000000000001'),
  'Officers host events for the organization; the organizer label is the organization');
select test_helpers.expect(
  (select count(*) = 1 from public.notifications where user_id = '80000000-0000-0000-0000-000000000001'
     and category = 'organizations' and data ->> 'route' = '/events/e8000000-0000-0000-0000-000000000001'),
  'Followers hear about the organization''s new event');
select test_helpers.expect_error($q$select test_helpers.org_event('e8000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000002', current_setting('test.org')::uuid, 'Hijack')$q$,
  'Creators cannot host events for organizations they don''t manage', '%organizations you manage%');
select test_helpers.reset_actor();
select test_helpers.org_event('e8000000-0000-0000-0000-000000000003', '80000000-0000-0000-0000-000000000005',
  current_setting('test.org')::uuid, 'Step Draft', 'draft');
select test_helpers.expect_error($q$update public.events set organization_id = null where id = 'e8000000-0000-0000-0000-000000000003'$q$,
  'The hosting organization cannot change', '%can''t be changed%');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 from public.notifications where category = 'organizations' and user_id = '80000000-0000-0000-0000-000000000001'),
  'Drafts do not notify followers');
select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
update public.events set status = 'published' where id = 'e8000000-0000-0000-0000-000000000003';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 2 from public.notifications where category = 'organizations' and user_id = '80000000-0000-0000-0000-000000000001'),
  'Publishing a draft notifies followers');

select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
update public.notification_preferences set in_app_enabled = false where category = 'organizations';
insert into public.notification_preferences (user_id, category, in_app_enabled) values (auth.uid(), 'organizations', false)
on conflict (user_id, category) do update set in_app_enabled = false;
select test_helpers.act_as('80000000-0000-0000-0000-000000000007');
update public.organizations set name = 'CSU Step Team' where id = current_setting('test.org')::uuid;
select test_helpers.reset_actor();
select test_helpers.expect(
  (select bool_and(host_name = 'CSU Step Team') from public.events where organization_id = current_setting('test.org')::uuid),
  'Renaming updates the organizer label on its events');
select test_helpers.expect(
  (select count(*) = 0 from public.audit_log where action = 'event.edited'),
  'The label sync is not logged as an admin edit');

-- ---------------------------------------------------------------------------
-- Posts
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000008');
insert into public.organization_followers (organization_id, user_id) values (current_setting('test.org')::uuid, auth.uid());
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into public.posts (university_id, author_id, body) values (current_setting('test.csu')::uuid, auth.uid(), 'hi')$q$,
  'Students cannot post (spec §9, §16)', '%row-level security%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($q$insert into public.posts (university_id, author_id, body) values (current_setting('test.csu')::uuid, auth.uid(), 'hi')$q$,
  'Alumni cannot post (spec §13)', '%row-level security%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000002');
insert into public.posts (id, university_id, author_id, body, audience)
values ('b8000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(), '  Office hours moved to 3pm.  ', 'member');
select test_helpers.expect_error($q$insert into public.posts (university_id, author_id, body, organization_id) values (current_setting('test.csu')::uuid, auth.uid(), 'Not mine', current_setting('test.org')::uuid)$q$,
  'Faculty cannot post for an organization they don''t manage', '%organizations you manage%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000008');
insert into public.posts (id, university_id, author_id, body)
values ('b8000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid, auth.uid(), 'Dining hall open late tonight.');
select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
insert into public.posts (id, university_id, author_id, body, organization_id)
values ('b8000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, '80000000-0000-0000-0000-000000000001',
        'Auditions Friday!', current_setting('test.org')::uuid);
insert into public.posts (id, university_id, author_id, body, event_id)
values ('b8000000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, auth.uid(),
        'Come to the show', 'e8000000-0000-0000-0000-000000000001');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select audience = 'university' and body = 'Office hours moved to 3pm.' from public.posts where id = 'b8000000-0000-0000-0000-000000000001'),
  'Faculty posts are school posts; the client cannot pick the audience');
select test_helpers.expect(
  (select audience = 'member' and author_id = '80000000-0000-0000-0000-000000000005' from public.posts where id = 'b8000000-0000-0000-0000-000000000002'),
  'Organization posts by an Active Member are member posts; the author is the caller');
select test_helpers.expect(
  (select count(*) = 0 from public.notifications where category = 'organizations' and title like '%posted'
     and user_id = '80000000-0000-0000-0000-000000000001'),
  'Followers who turned the category off are not notified');
select test_helpers.expect(
  (select count(*) = 0 from public.notifications where category = 'organizations'
     and user_id = '80000000-0000-0000-0000-000000000002'),
  'Members who unfollowed are not notified');
select test_helpers.expect(
  (select count(*) = 1 from public.notifications where category = 'organizations' and title = 'CSU Step Team posted'
     and user_id = '80000000-0000-0000-0000-000000000008' and data ->> 'route' = '/organizations/' || current_setting('test.org')),
  'Followers are notified of new organization posts');
select test_helpers.act_as('80000000-0000-0000-0000-000000000002');
insert into public.posts (id, university_id, author_id, body, event_id)
values ('b8000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, auth.uid(),
        'Students: check out the step show', 'e8000000-0000-0000-0000-000000000001');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select audience = 'member' from public.posts where id = 'b8000000-0000-0000-0000-000000000006'),
  'Linking a member event makes the post member content (alumni can''t open the event)');

select test_helpers.act_as('80000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select array_agg(id order by id) = array['b8000000-0000-0000-0000-000000000001'::uuid, 'b8000000-0000-0000-0000-000000000005'::uuid] from public.posts),
  'Alumni see school posts only');
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) = 5 from public.posts), 'Students see all campus posts');
update public.posts set body = 'edited by Ana' where id = 'b8000000-0000-0000-0000-000000000001';
delete from public.posts where id = 'b8000000-0000-0000-0000-000000000001';
select test_helpers.act_as('80000000-0000-0000-0000-000000000006');
select test_helpers.expect((select count(*) = 0 from public.posts), 'Other universities see no posts');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select body = 'Office hours moved to 3pm.' from public.posts where id = 'b8000000-0000-0000-0000-000000000001'),
  'Members cannot edit or delete other people''s posts');

select test_helpers.act_as('80000000-0000-0000-0000-000000000002');
update public.posts set body = 'Office hours moved to 4pm.' where id = 'b8000000-0000-0000-0000-000000000001';
select test_helpers.expect_error($q$update public.posts set audience = 'member' where id = 'b8000000-0000-0000-0000-000000000001'$q$,
  'Authors cannot change the audience', '%can''t be changed%');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select body = 'Office hours moved to 4pm.' and edited_at is not null from public.posts where id = 'b8000000-0000-0000-0000-000000000001'),
  'Authors edit their posts and the edit is marked');

select test_helpers.act_as('80000000-0000-0000-0000-000000000007');
delete from public.posts where id = 'b8000000-0000-0000-0000-000000000002';
select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
delete from public.posts where id = 'b8000000-0000-0000-0000-000000000005';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 0 from public.posts where id in ('b8000000-0000-0000-0000-000000000002', 'b8000000-0000-0000-0000-000000000005')),
  'Organization managers remove organization posts; moderators remove any post');
select test_helpers.expect(
  (select count(*) = 2 from public.audit_log where action = 'post.deleted'),
  'Removing someone else''s post is audit logged');

-- ---------------------------------------------------------------------------
-- Suspension (University Admins only)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
select test_helpers.expect_error($q$update public.organizations set status = 'suspended' where id = current_setting('test.org')::uuid$q$,
  'Suspending needs a reason', '%reason%');
update public.organizations set status = 'suspended', suspended_reason = 'Under review' where id = current_setting('test.org')::uuid;
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select count(*) = 0 from public.organizations where id = current_setting('test.org')::uuid),
  'Suspended organizations are hidden from members');
select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  (select status = 'suspended' from public.organizations where id = current_setting('test.org')::uuid),
  'Managers still see their suspended organization');
select test_helpers.expect_error($q$insert into public.posts (university_id, author_id, body, organization_id) values (current_setting('test.csu')::uuid, auth.uid(), 'still here', current_setting('test.org')::uuid)$q$,
  'Suspended organizations cannot post', '%suspended%');
select test_helpers.expect_error($q$select test_helpers.org_event('e8000000-0000-0000-0000-000000000009', auth.uid(), current_setting('test.org')::uuid, 'Suspended show')$q$,
  'Suspended organizations cannot host events', '%suspended%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
update public.organizations set status = 'active' where id = current_setting('test.org')::uuid;
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 2 from public.audit_log where action in ('organization.suspended', 'organization.restored')),
  'Suspending and restoring are audit logged');
select test_helpers.expect(
  (select count(*) = 2 from public.notifications where user_id = '80000000-0000-0000-0000-000000000005'
     and title in ('Organization suspended', 'Organization restored')),
  'The owner is told about suspension and restoration');
select test_helpers.expect(
  (select suspended_at is null and suspended_reason is null from public.organizations where id = current_setting('test.org')::uuid),
  'Restoring clears the suspension details');

-- ---------------------------------------------------------------------------
-- Analytics (aggregates only)
-- ---------------------------------------------------------------------------
insert into public.event_registrations (event_id, user_id, university_id) values
  ('e8000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid),
  ('e8000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid);
insert into public.event_attendance (event_id, user_id, university_id, distance_m, accuracy_m, radius_m)
values ('e8000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, 5, 8, 50);
select test_helpers.act_as('80000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  (select (a ->> 'registrations')::int = 2 and (a ->> 'check_ins')::int = 1 and (a ->> 'followers')::int = 2
          and (a ->> 'events_published')::int = 2 and (a ->> 'posts')::int = 0
          and jsonb_array_length(a -> 'events') = 2
          and not (a::text like '%Ana%')
   from public.organization_analytics(current_setting('test.org')::uuid) a),
  'Officers see organization analytics as counts, without names');
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select public.organization_analytics(current_setting('test.org')::uuid)$q$,
  'Students cannot see organization analytics', '%managers%');
select test_helpers.expect_error($q$select public.my_event_analytics()$q$,
  'Students have no creator analytics', '%creators%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select public.organization_analytics(current_setting('test.org')::uuid)$q$,
  'Faculty cannot see another organization''s analytics', '%managers%');
select test_helpers.expect(
  (select (a ->> 'events_published')::int = 0 and (a ->> 'posts')::int = 2 from public.my_event_analytics() a),
  'Creators see analytics for their own events and posts');
select test_helpers.act_as('80000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  (select (a ->> 'registrations')::int = 2 and (a ->> 'check_ins')::int = 1 from public.my_event_analytics() a),
  'my_event_analytics counts the events you created');
select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
select test_helpers.expect(
  (select (a ->> 'organization_id') = current_setting('test.org') from public.organization_analytics(current_setting('test.org')::uuid) a),
  'University Admins can see any organization''s analytics');
select test_helpers.act_as('80000000-0000-0000-0000-000000000006');
select test_helpers.expect_error($q$select public.organization_analytics(current_setting('test.org')::uuid)$q$,
  'Admins of another university cannot see analytics', '%managers%');

-- ---------------------------------------------------------------------------
-- Logos
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000007');
insert into storage.objects (bucket_id, name) values ('organization-logos', current_setting('test.csu') || '/' || current_setting('test.org') || '/logo.jpg');
update public.organizations set logo_path = current_setting('test.csu') || '/' || current_setting('test.org') || '/logo.jpg' where id = current_setting('test.org')::uuid;
select test_helpers.expect_error($q$update public.organizations set logo_path = 'elsewhere/logo.jpg' where id = current_setting('test.org')::uuid$q$,
  'Logos must live in the organization''s folder', '%own folder%');
select test_helpers.act_as('80000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into storage.objects (bucket_id, name) values ('organization-logos', current_setting('test.csu') || '/' || current_setting('test.org') || '/x.jpg')$q$,
  'Members cannot upload logos for organizations they don''t manage', '%row-level security%');
select test_helpers.expect((select count(*) = 1 from storage.objects where bucket_id = 'organization-logos'), 'Members can see logos');
select test_helpers.act_as('80000000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) = 0 from storage.objects where bucket_id = 'organization-logos'),
  'Alumni cannot read Active Member organization logos');

-- ---------------------------------------------------------------------------
-- Removing officers, deleting organizations and accounts
-- ---------------------------------------------------------------------------
select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
delete from public.organization_members where organization_id = current_setting('test.org')::uuid and user_id = '80000000-0000-0000-0000-000000000007';
select test_helpers.act_as('80000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) = 0 from public.my_organizations() where id = current_setting('test.org')::uuid),
  'A removed officer no longer manages the organization');
select test_helpers.expect_error($q$insert into public.posts (university_id, author_id, body, organization_id) values (current_setting('test.csu')::uuid, auth.uid(), 'still me', current_setting('test.org')::uuid)$q$,
  'A removed officer cannot post for it', '%organizations you manage%');

select test_helpers.act_as('80000000-0000-0000-0000-000000000005');
delete from public.organizations where id = '0a000000-0000-0000-0000-000000000002';
select test_helpers.expect((select count(*) = 0 from public.organizations where id = '0a000000-0000-0000-0000-000000000002'),
  'Owners can delete their organization');
select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
delete from public.organizations where id = current_setting('test.org')::uuid;
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 from public.audit_log where action = 'organization.deleted'),
  'An admin deleting someone''s organization is audit logged');
select test_helpers.expect(
  (select bool_and(organization_id is null and host_name = 'CSU Step Team') from public.events where id in ('e8000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000003')),
  'Events stay when their organization is deleted, keeping the organizer label');

select test_helpers.act_as('80000000-0000-0000-0000-000000000003');
select test_helpers.reset_actor();
delete from auth.users where id = '80000000-0000-0000-0000-000000000003';
select test_helpers.expect((select count(*) = 0 from public.organizations where id = '0a000000-0000-0000-0000-000000000003'),
  'Deleting an account removes the organizations it owns');

rollback;
