-- Phase 3: interests, notifications, search and profile photo tests.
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

insert into public.universities (id, name, short_name, slug)
values ('00000000-0000-0000-0000-0000000000b2', 'Other University', 'OU', 'other-university');
insert into public.university_email_rules (university_id, account_type, domain, required_local_suffix, example)
values ('00000000-0000-0000-0000-0000000000b2', 'student', 'ou.test', null, 'x@ou.test');

-- Fixtures: confirmed students verify automatically (and get a welcome notification).
select test_helpers.sign_up('30000000-0000-0000-0000-000000000001', 'ana.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ana Student"}', true);
select test_helpers.sign_up('30000000-0000-0000-0000-000000000002', 'ben.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ben Builder"}', true);
select test_helpers.sign_up('30000000-0000-0000-0000-000000000003', 'una.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Una Unconfirmed"}', false);
select test_helpers.sign_up('30000000-0000-0000-0000-000000000004', 'olga@ou.test',
  '{"account_type":"student","display_name":"Olga Other","university_id":"00000000-0000-0000-0000-0000000000b2"}', true);
select test_helpers.sign_up('30000000-0000-0000-0000-0000000000ad', 'dean@centralstate.edu',
  '{"account_type":"staff","display_name":"Dana Dean","job_title":"Dean of Students"}', true);
update public.profiles set verification_status = 'verified', verified_at = now()
where id = '30000000-0000-0000-0000-0000000000ad';
insert into public.university_admins (university_id, user_id)
values (current_setting('test.csu')::uuid, '30000000-0000-0000-0000-0000000000ad');

-- ---------------------------------------------------------------------------
-- Interests
-- ---------------------------------------------------------------------------
-- Phase 14 (6000): anon has no table grant at all now, so check the privilege instead of
-- counting rows (a select as anon raises "permission denied").
select test_helpers.expect(not has_table_privilege('anon', 'public.interests', 'select'),
  'anon cannot read the interest catalog');

select test_helpers.act_as('30000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) >= 30 from public.interests), 'members can read the interest catalog');
insert into public.profile_interests (user_id, interest_key)
values (auth.uid(), 'basketball'), (auth.uid(), 'tech'), (auth.uid(), 'step_stroll');
select test_helpers.expect((select count(*) = 3 from public.profile_interests where user_id = auth.uid()),
  'member saves their interests');
select test_helpers.expect_error(
  $$insert into public.profile_interests (user_id, interest_key)
    values ('30000000-0000-0000-0000-000000000002', 'football')$$,
  'member cannot set someone else''s interests');
select test_helpers.expect_error(
  $$insert into public.profile_interests (user_id, interest_key) values (auth.uid(), 'not_real')$$,
  'unknown interests are refused');
insert into public.profile_interests (user_id, interest_key)
select auth.uid(), key from public.interests
where key not in ('basketball', 'tech', 'step_stroll') order by sort_order limit 7;
select test_helpers.expect_error(
  $$insert into public.profile_interests (user_id, interest_key) values (auth.uid(), 'research')$$,
  'at most 10 interests', '%up to 10%');
select test_helpers.reset_actor();

select test_helpers.act_as('30000000-0000-0000-0000-000000000002');
select test_helpers.expect(
  (select count(*) = 10 from public.profile_interests where user_id = '30000000-0000-0000-0000-000000000001'),
  'verified members see interests of members at their university');
select test_helpers.reset_actor();
select test_helpers.act_as('30000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select count(*) = 0 from public.profile_interests where user_id = '30000000-0000-0000-0000-000000000001'),
  'another university cannot see CSU members'' interests');
select test_helpers.reset_actor();
select test_helpers.act_as('30000000-0000-0000-0000-000000000003');
select test_helpers.expect(
  (select count(*) = 0 from public.profile_interests where user_id = '30000000-0000-0000-0000-000000000001'),
  'unverified accounts cannot see others'' interests');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '30000000-0000-0000-0000-000000000001' and category = 'account'
      and title = 'You’re verified' and body like '%Central State University%'),
  'automatic student verification sends a welcome notification');
select test_helpers.expect(
  not exists (select 1 from public.notifications where user_id = '30000000-0000-0000-0000-000000000003'),
  'unconfirmed accounts get no verification notification');

-- Active Member application -> approval notification
select test_helpers.act_as('30000000-0000-0000-0000-000000000002');
insert into public.active_member_applications
  (applicant_id, university_id, organization_name, organization_category, applicant_role_title, description)
values (auth.uid(), current_setting('test.csu')::uuid, 'Marauder Robotics', 'Club', 'Founder',
        'Robotics builds and workshops open to every CSU student.');
select test_helpers.reset_actor();
select test_helpers.act_as('30000000-0000-0000-0000-0000000000ad');
select public.review_active_member_application(
  (select application_id from public.list_pending_active_member_applications()), true, 'Welcome');
select test_helpers.reset_actor();
select test_helpers.expect(
  exists (select 1 from public.notifications where user_id = '30000000-0000-0000-0000-000000000002'
            and title = 'You’re an Active Member' and body like 'Marauder Robotics%'
            and data ->> 'route' = '/active-member'),
  'application approval notifies the applicant with a link');

select test_helpers.act_as('30000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) = 1 from public.notifications), 'members only see their own notifications');
select test_helpers.expect_error(
  $$insert into public.notifications (user_id, category, title) values (auth.uid(), 'account', 'Fake')$$,
  'members cannot create notifications');
select test_helpers.expect_error(
  $$update public.notifications set title = 'Edited' where user_id = auth.uid()$$,
  'members cannot edit notification content');
update public.notifications set read_at = now() where user_id = auth.uid();
select test_helpers.expect((select count(*) = 0 from public.notifications where read_at is null),
  'members can mark notifications read');
update public.notifications set read_at = null where user_id = auth.uid();
select test_helpers.expect(public.mark_all_notifications_read() = 1, 'mark_all_notifications_read marks unread ones');
update public.notifications set read_at = now() where user_id = '30000000-0000-0000-0000-000000000002';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 2 from public.notifications where user_id = '30000000-0000-0000-0000-000000000002' and read_at is null),
  'members cannot mark someone else''s notifications');

-- Preferences
select test_helpers.act_as('30000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.notification_preferences (user_id, category, in_app_enabled) values (auth.uid(), 'account', false)$$,
  'account notifications cannot be turned off');
select test_helpers.expect_error(
  $$insert into public.notification_preferences (user_id, category, in_app_enabled) values (auth.uid(), 'event_reminders', false)$$,
  'event reminders cannot be turned off (the at-start notice always goes out)');
insert into public.notification_preferences (user_id, category, in_app_enabled)
values (auth.uid(), 'hype_man', false);
select test_helpers.expect_error(
  $$insert into public.notification_preferences (user_id, category, in_app_enabled)
    values ('30000000-0000-0000-0000-000000000002', 'posts', false)$$,
  'members cannot change someone else''s preferences');
select test_helpers.reset_actor();
select private.notify('30000000-0000-0000-0000-000000000001', 'hype_man', 'Starts soon', '');
select private.notify('30000000-0000-0000-0000-000000000001', 'university_announcements', 'Snow day', '');
select test_helpers.expect(
  not exists (select 1 from public.notifications where user_id = '30000000-0000-0000-0000-000000000001' and title = 'Starts soon')
  and exists (select 1 from public.notifications where user_id = '30000000-0000-0000-0000-000000000001' and title = 'Snow day'),
  'disabled categories are not delivered; others still are');
select test_helpers.expect(
  (select university_id = current_setting('test.csu')::uuid from public.notifications where title = 'Snow day'),
  'notifications carry the recipient''s university');
select test_helpers.expect(
  exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'notifications'),
  'notifications are published for the live unread badge');

-- ---------------------------------------------------------------------------
-- Search
-- ---------------------------------------------------------------------------
select test_helpers.act_as('30000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select title = 'Ben Builder' and subtitle = 'Marauder Robotics' and kind = 'active_member'
     from public.search_campus('robot') where kind = 'active_member'),
  'search finds an Active Member by organization name');
select test_helpers.expect(
  (select count(*) = 1 from public.search_campus('robot') where kind = 'organization' and title = 'Marauder Robotics'),
  'search also finds the organization profile created on approval (Phase 6)');
select test_helpers.expect((select count(*) = 1 from public.search_campus('BEN')), 'search is case-insensitive');
select test_helpers.expect((select count(*) = 0 from public.search_campus('Ana')),
  'regular students are not listed in search (only Active Members)');
select test_helpers.expect((select count(*) = 0 from public.search_campus('r')), 'one-character queries return nothing');
select test_helpers.expect((select count(*) = 0 from public.search_campus('%%')), 'wildcards are matched literally');
select test_helpers.expect((select count(*) = 1 from public.search_campus('robot', 20, 1)), 'search paginates');
select test_helpers.expect((select count(*) = 0 from public.search_campus('robot', 20, 2)), 'search paginates past the end');
select test_helpers.reset_actor();
select test_helpers.act_as('30000000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) = 0 from public.search_campus('robot')),
  'another university does not see CSU Active Members');
select test_helpers.reset_actor();
select test_helpers.act_as('30000000-0000-0000-0000-000000000003');
select test_helpers.expect_error($$select * from public.search_campus('robot')$$, 'unverified accounts cannot search');
select test_helpers.reset_actor();
select test_helpers.act_as_anon();
select test_helpers.expect_error($$select * from public.search_campus('robot')$$, 'anon cannot search');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Profile photos (Storage policies + avatar_path validation)
-- ---------------------------------------------------------------------------
select test_helpers.expect(
  (select not public and file_size_limit = 2097152 and allowed_mime_types @> array['image/jpeg']
     from storage.buckets where id = 'avatars'),
  'avatars bucket is private with size and type limits');

select test_helpers.act_as('30000000-0000-0000-0000-000000000001');
insert into storage.objects (bucket_id, name)
values ('avatars', current_setting('test.csu') || '/30000000-0000-0000-0000-000000000001/a1.jpg');
select test_helpers.expect_error(
  $$insert into storage.objects (bucket_id, name)
    values ('avatars', current_setting('test.csu') || '/30000000-0000-0000-0000-000000000002/x.jpg')$$,
  'cannot upload into another member''s folder');
select test_helpers.expect_error(
  $$insert into storage.objects (bucket_id, name)
    values ('avatars', '00000000-0000-0000-0000-0000000000b2/30000000-0000-0000-0000-000000000001/x.jpg')$$,
  'cannot upload into another university''s folder');
select test_helpers.expect_error(
  $$insert into storage.objects (bucket_id, name)
    values ('avatars', current_setting('test.csu') || '/30000000-0000-0000-0000-000000000001/deep/x.jpg')$$,
  'cannot upload into nested folders');
update public.profiles
set avatar_path = current_setting('test.csu') || '/30000000-0000-0000-0000-000000000001/a1.jpg'
where id = auth.uid();
select test_helpers.expect_error(
  $$update public.profiles
    set avatar_path = current_setting('test.csu') || '/30000000-0000-0000-0000-000000000002/x.jpg'
    where id = auth.uid()$$,
  'avatar_path cannot point at someone else''s photo');
select test_helpers.expect_error(
  $$update public.profiles set avatar_path = '../../etc/passwd' where id = auth.uid()$$,
  'avatar_path must be a plain file in your folder');
select test_helpers.reset_actor();

select test_helpers.act_as('30000000-0000-0000-0000-000000000002');
select test_helpers.expect((select count(*) = 1 from storage.objects where bucket_id = 'avatars'),
  'members can see profile photos at their university');
delete from storage.objects where bucket_id = 'avatars';
select test_helpers.reset_actor();
select test_helpers.expect((select count(*) = 1 from storage.objects where bucket_id = 'avatars'),
  'members cannot delete someone else''s photo');
select test_helpers.act_as('30000000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) = 0 from storage.objects where bucket_id = 'avatars'),
  'another university cannot see CSU profile photos');
select test_helpers.reset_actor();
select test_helpers.act_as('30000000-0000-0000-0000-000000000001');
delete from storage.objects where bucket_id = 'avatars';
select test_helpers.reset_actor();
select test_helpers.expect((select count(*) = 0 from storage.objects where bucket_id = 'avatars'),
  'members can delete their own photo');

rollback;
