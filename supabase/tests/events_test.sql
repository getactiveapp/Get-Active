-- Phase 4: events, registrations, reminders, search and event images.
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

-- Fixtures
select test_helpers.sign_up('40000000-0000-0000-0000-000000000001', 'ana.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ana Student"}', true);
select test_helpers.sign_up('40000000-0000-0000-0000-000000000002', 'ben.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ben Builder"}', true);
select test_helpers.sign_up('40000000-0000-0000-0000-000000000003', 'una.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Una Unconfirmed"}', false);
select test_helpers.sign_up('40000000-0000-0000-0000-000000000004', 'olga@ou.test',
  '{"account_type":"student","display_name":"Olga Other","university_id":"00000000-0000-0000-0000-0000000000b2"}', true);
select test_helpers.sign_up('40000000-0000-0000-0000-000000000005', 'fay@centralstate.edu',
  '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('40000000-0000-0000-0000-000000000006', 'al@example.com',
  '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('40000000-0000-0000-0000-0000000000ad', 'dean@centralstate.edu',
  '{"account_type":"staff","display_name":"Dana Dean","job_title":"Dean of Students"}', true);
update public.profiles set verification_status = 'verified', verified_at = now()
where id in ('40000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000006',
             '40000000-0000-0000-0000-0000000000ad');
insert into public.university_admins (university_id, user_id)
values (current_setting('test.csu')::uuid, '40000000-0000-0000-0000-0000000000ad');
insert into public.profile_interests (user_id, interest_key)
values ('40000000-0000-0000-0000-000000000001', 'basketball');

-- ---------------------------------------------------------------------------
-- Creating events
-- ---------------------------------------------------------------------------
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name)
    values (current_setting('test.csu')::uuid, auth.uid(), 'Student party', 'lifestyle',
            now() + interval '1 day', now() + interval '1 day 2 hours', 'Quad')$$,
  'students cannot create events');
select test_helpers.reset_actor();

select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
insert into public.events (id, university_id, created_by, title, description, category, tags,
                           starts_at, ends_at, location_name, going_count, host_name)
values ('e0000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(),
        '  Hoops Night ', 'Pickup basketball for everyone.', 'sports', array['basketball'],
        now() + interval '2 days', now() + interval '2 days 2 hours', 'Beacom Gym', 50, 'The President');
select test_helpers.expect(
  (select going_count = 0 and host_name = 'Fay Faculty' and title = 'Hoops Night' and status = 'draft'
     and created_by = auth.uid()
   from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'creators can draft events; organizer, count and trimming are set by the database');
select test_helpers.expect_error(
  $$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name)
    values ('00000000-0000-0000-0000-0000000000b2', auth.uid(), 'Elsewhere', 'arts',
            now() + interval '1 day', now() + interval '1 day 1 hour', 'Hall')$$,
  'creators cannot create events at another university');
select test_helpers.expect_error(
  $$insert into public.events (university_id, created_by, title, category, tags, starts_at, ends_at, location_name)
    values (current_setting('test.csu')::uuid, auth.uid(), 'Bad tag', 'arts', array['not_real'],
            now() + interval '1 day', now() + interval '1 day 1 hour', 'Hall')$$,
  'unknown tags are refused', '%Unknown event tag%');
select test_helpers.expect_error(
  $$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name, status)
    values (current_setting('test.csu')::uuid, auth.uid(), 'Yesterday', 'arts',
            now() - interval '1 day', now() - interval '23 hours', 'Hall', 'published')$$,
  'events cannot be published in the past', '%future%');
select test_helpers.expect_error(
  $$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name)
    values (current_setting('test.csu')::uuid, auth.uid(), 'Backwards', 'arts',
            now() + interval '2 days', now() + interval '1 day', 'Hall')$$,
  'events must end after they start');
select test_helpers.reset_actor();

select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  not exists (select 1 from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'drafts are hidden from members');
select test_helpers.reset_actor();

-- Publish
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
select test_helpers.expect_error(
  $$update public.events set status = 'published' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'publishing needs the event''s address', '%address%');
update public.events set location_address = '1 Brown Dr, Wilberforce, OH 45384'
where id = 'e0000000-0000-0000-0000-000000000001';
update public.events set status = 'published' where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.expect_error(
  $$update public.events set location_address = '' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'a published event can''t lose its address', '%address%');
select test_helpers.expect_error(
  $$update public.events set description = 'Short' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'a published event keeps a real description', '%description%');
select test_helpers.expect(
  (select published_at is not null from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'publishing stamps published_at');
select test_helpers.expect_error(
  $$update public.events set going_count = 500 where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'creators cannot inflate popularity', '%can''t be changed%');
select test_helpers.expect_error(
  $$update public.events set host_name = 'University President' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'creators cannot change the organizer name', '%can''t be changed%');
select test_helpers.expect_error(
  $$update public.events set status = 'draft' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'published events cannot go back to draft', '%Cancel it instead%');
select test_helpers.reset_actor();

select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select count(*) = 1 from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'verified members see published events at their university');
update public.events set title = 'Hacked' where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select title = 'Hoops Night' from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'members cannot edit someone else''s event');
select test_helpers.act_as('40000000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) = 0 from public.events), 'another university sees no CSU events');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) = 0 from public.events), 'unverified accounts see no events');
select test_helpers.reset_actor();
select test_helpers.act_as_anon();
select test_helpers.expect_error($$select count(*) from public.events$$, 'anon cannot read events');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Registration / I'm Going
-- ---------------------------------------------------------------------------
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid)$$,
  'members cannot register someone else');
insert into public.event_registrations (event_id, user_id, university_id)
values ('e0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid);
select test_helpers.expect(
  (select going_count = 1 from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'registering increments the going count');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid)$$,
  'members cannot register twice');
update public.event_registrations set created_at = now() - interval '9 days' where user_id = auth.uid();
select test_helpers.expect(
  (select created_at = now() from public.event_registrations where user_id = auth.uid()),
  'members cannot edit registration bookkeeping');
select test_helpers.reset_actor();

-- Capacity
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
update public.events set capacity = 1, registration_required = true
where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000002');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid)$$,
  'full events refuse registrations', '%full%');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid)$$,
  'a repeat RSVP on a full event says already going, not full', '%already going%');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
update public.events set capacity = 3 where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000002');
insert into public.event_registrations (event_id, user_id, university_id)
values ('e0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid);
select test_helpers.expect(
  (select count(*) = 1 from public.event_registrations),
  'members see only their own registrations');
select test_helpers.reset_actor();
-- Alumni can register too (§13 view applicable events; events.register).
select test_helpers.act_as('40000000-0000-0000-0000-000000000006');
insert into public.event_registrations (event_id, user_id, university_id)
values ('e0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid);
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  (select count(*) = 3 from public.event_registrations where event_id = 'e0000000-0000-0000-0000-000000000001'),
  'event creators see who registered for their event');
select test_helpers.expect_error(
  $$update public.events set capacity = 2 where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'capacity cannot drop below the number going', '%already going%');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) = 0 from public.event_registrations),
  'another university sees no CSU registrations');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000001', auth.uid(), '00000000-0000-0000-0000-0000000000b2')$$,
  'another university cannot register for CSU events');
select test_helpers.reset_actor();

-- Un-going
select test_helpers.act_as('40000000-0000-0000-0000-000000000006');
delete from public.event_registrations where user_id = auth.uid();
select test_helpers.expect(
  (select going_count = 2 from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'cancelling a registration decrements the going count');
select test_helpers.reset_actor();

-- Drafts can't be registered for
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at, location_name)
values ('e0000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, auth.uid(),
        'Draft workshop', 'career', now() + interval '3 days', now() + interval '3 days 1 hour', 'Library');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000002', auth.uid(), current_setting('test.csu')::uuid)$$,
  'drafts cannot be registered for');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Reminders (§32 event reminders and event-start notifications)
-- ---------------------------------------------------------------------------
update public.events set starts_at = now() + interval '30 minutes', ends_at = now() + interval '3 hours'
where id = 'e0000000-0000-0000-0000-000000000001';
-- Registered well before the reminder moment.
update public.event_registrations set created_at = now() - interval '2 days'
where event_id = 'e0000000-0000-0000-0000-000000000001';
insert into public.event_reminder_preferences (user_id, minutes_before)
values ('40000000-0000-0000-0000-000000000002', '{}');
select test_helpers.expect(private.send_event_reminders(now()) = 1,
  'early reminders go to members who want them (default: 1 hour before)');
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000001' and category = 'event_reminders'
      and title = 'Starting soon: Hoops Night' and data ->> 'route' = '/events/e0000000-0000-0000-0000-000000000001'),
  'a member gets one "starting soon" reminder');
select test_helpers.expect(
  not exists (select 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000002' and category = 'event_reminders'),
  'members who chose no early reminders get none');
select test_helpers.expect(private.send_event_reminders(now()) = 0, 'reminders are sent once');
select test_helpers.expect(private.send_event_reminders(now() + interval '31 minutes') = 2,
  'an "is starting" notification goes to everyone going when the event starts');
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000001' and title = 'Hoops Night is starting'),
  'members get the event-start notification');
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000002' and title = 'Hoops Night is starting'),
  'the event-start notification can''t be turned off');
select test_helpers.expect(private.send_event_reminders(now() + interval '32 minutes') = 0,
  'event-start notifications are sent once');
delete from public.event_reminder_preferences;
-- restore a future time for the rest of the tests
update public.events set starts_at = now() + interval '2 days', ends_at = now() + interval '2 days 2 hours'
where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  (select count(*) = 2 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000001' and category = 'event_changes'
      and title = 'Event updated'),
  'rescheduling notifies registrants');
delete from public.notifications where category = 'event_changes';

-- ---------------------------------------------------------------------------
-- Event changes and cancellation (§32)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
update public.events set location_name = 'Student Center Ballroom'
where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000001' and category = 'event_changes'
      and title = 'Event updated' and body like '%Student Center Ballroom%'),
  'registrants hear about location changes');
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000002' and category = 'event_changes'),
  'event-change notifications are separate from reminder preferences');
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
update public.events set description = 'Bring water.' where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000001' and category = 'event_changes'),
  'description edits do not notify');

-- Search and recommendations (before cancelling)
select test_helpers.act_as('40000000-0000-0000-0000-000000000002');
select test_helpers.expect(
  (select count(*) = 1 from public.search_events('hoops')), 'search finds events by title');
select test_helpers.expect(
  (select count(*) = 1 from public.search_events('ballroom')), 'search finds events by location');
select test_helpers.expect(
  (select count(*) = 1 from public.search_events('fay')), 'search finds events by organizer');
select test_helpers.expect(
  (select count(*) = 0 from public.search_events('hoops', 'arts')), 'category filter applies');
select test_helpers.expect(
  (select count(*) = 0 from public.search_events(null, null, null, now() + interval '1 day')),
  'date window filter applies');
select test_helpers.expect(
  (select count(*) = 0 from public.search_events('h%s')), 'LIKE wildcards in queries are escaped');
select test_helpers.expect(
  (select count(*) = 1 from public.search_campus('hoops') where kind = 'event'),
  'campus search includes events');
select test_helpers.reset_actor();

select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
insert into public.events (id, university_id, created_by, title, category, tags, starts_at, ends_at, location_name,
                           location_address, description, status)
values ('e0000000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, auth.uid(),
        'Intramural basketball draft', 'sports', array['basketball'],
        now() + interval '4 days', now() + interval '4 days 1 hour', 'Rec Center',
        '2 Campus Dr, Wilberforce, OH', 'Sign-ups for intramural basketball.', 'published'),
       ('e0000000-0000-0000-0000-000000000004', current_setting('test.csu')::uuid, auth.uid(),
        'Poetry slam', 'arts', array['poetry_writing'],
        now() + interval '4 days', now() + interval '4 days 1 hour', 'Library',
        '3 Campus Dr, Wilberforce, OH', 'Open mic poetry night.', 'published');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select array_agg(id::text) = array['e0000000-0000-0000-0000-000000000003'] from public.recommended_events()),
  'recommendations match interests and skip events you already registered for');
select test_helpers.expect(
  (select (array_agg(id::text))[1] = 'e0000000-0000-0000-0000-000000000001' from public.search_events(null, null, null, null, 'popular')),
  'popular sort puts the most-attended event first');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) = 0 from public.search_events('hoops')),
  'search is limited to your university');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Event images (secure uploads)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
insert into storage.objects (bucket_id, name)
values ('event-images', current_setting('test.csu') || '/e0000000-0000-0000-0000-000000000001/cover.jpg');
update public.events set image_path = current_setting('test.csu') || '/e0000000-0000-0000-0000-000000000001/cover.jpg'
where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.expect_error(
  $$update public.events set image_path = current_setting('test.csu') || '/e0000000-0000-0000-0000-000000000003/x.jpg'
    where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'image_path must be inside the event''s folder', '%own folder%');
insert into storage.objects (bucket_id, name)
values ('event-images', current_setting('test.csu') || '/e0000000-0000-0000-0000-000000000002/draft.jpg');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into storage.objects (bucket_id, name)
    values ('event-images', current_setting('test.csu') || '/e0000000-0000-0000-0000-000000000001/evil.jpg')$$,
  'members cannot upload images to events they don''t manage');
select test_helpers.expect(
  (select count(*) = 1 from storage.objects where bucket_id = 'event-images'),
  'members see images of published events only, not drafts');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select count(*) = 0 from storage.objects where bucket_id = 'event-images'),
  'another university cannot see CSU event images');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Cancelling, deleting and moderation
-- ---------------------------------------------------------------------------
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
delete from public.events where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  exists (select 1 from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'creators cannot delete a published event (they cancel it)');
delete from public.events where id = 'e0000000-0000-0000-0000-000000000002';
select test_helpers.expect(
  not exists (select 1 from public.events where id = 'e0000000-0000-0000-0000-000000000002'),
  'creators can delete their drafts');
update public.events set status = 'cancelled', cancellation_reason = 'Gym flooded.'
where id = 'e0000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  (select cancelled_at is not null from public.events where id = 'e0000000-0000-0000-0000-000000000001'),
  'cancelling stamps cancelled_at');
select test_helpers.expect_error(
  $$update public.events set title = 'Back on' where id = 'e0000000-0000-0000-0000-000000000001'$$,
  'cancelled events cannot be edited', '%Cancelled events%');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 from public.notifications
    where user_id = '40000000-0000-0000-0000-000000000001' and title = 'Event cancelled'
      and body like '%Gym flooded.%'),
  'registrants are told when an event is cancelled');
select test_helpers.expect(
  not exists (select 1 from public.audit_log where action like 'event.%'),
  'creators managing their own events are not logged as moderation');
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid)$$,
  'cancelled events refuse registrations');
select test_helpers.expect(
  (select count(*) = 1 from public.events where id = 'e0000000-0000-0000-0000-000000000001' and status = 'cancelled'),
  'members still see a cancelled event they registered for');
select test_helpers.expect(
  (select count(*) = 0 from public.search_events('hoops')), 'cancelled events leave discovery');
select test_helpers.reset_actor();

-- University Admin moderation
select test_helpers.act_as('40000000-0000-0000-0000-0000000000ad');
update public.events set status = 'cancelled', cancellation_reason = 'Not an approved activity.'
where id = 'e0000000-0000-0000-0000-000000000004';
delete from public.events where id = 'e0000000-0000-0000-0000-000000000003';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 from public.audit_log where action = 'event.cancelled'
     and target_id = 'e0000000-0000-0000-0000-000000000004'
     and actor_id = '40000000-0000-0000-0000-0000000000ad'),
  'admin cancellations are audited');
select test_helpers.expect(
  (select count(*) = 1 from public.audit_log where action = 'event.deleted'
     and target_id = 'e0000000-0000-0000-0000-000000000003'),
  'admin deletions are audited');

-- Ended events
insert into public.events (id, university_id, created_by, title, category, starts_at, ends_at, location_name,
                           location_address, description, status)
values ('e0000000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid,
        '40000000-0000-0000-0000-000000000005', 'Yesterday''s mixer', 'community',
        now() - interval '1 day', now() - interval '23 hours', 'Quad',
        '4 Campus Dr, Wilberforce, OH', 'A mixer on the quad.', 'published');
insert into public.event_registrations (event_id, user_id, university_id)
values ('e0000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid);
select test_helpers.act_as('40000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('e0000000-0000-0000-0000-000000000005', auth.uid(), current_setting('test.csu')::uuid)$$,
  'ended events refuse registrations', '%ended%');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000002');
select test_helpers.expect_error(
  $$delete from public.event_registrations where event_id = 'e0000000-0000-0000-0000-000000000005'$$,
  'RSVPs are locked after an event ends', '%after the event ends%');
select test_helpers.reset_actor();
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
select test_helpers.expect_error(
  $$update public.events set title = 'Rewrite history' where id = 'e0000000-0000-0000-0000-000000000005'$$,
  'ended events cannot be edited', '%ended%');
select test_helpers.reset_actor();

-- Account deletion removes registrations and keeps counts right
delete from auth.users where id = '40000000-0000-0000-0000-000000000002';
select test_helpers.expect(
  (select going_count = 0 from public.events where id = 'e0000000-0000-0000-0000-000000000005'),
  'deleting an account removes its registrations from the count');

-- Rate limit (§44)
select test_helpers.act_as('40000000-0000-0000-0000-000000000005');
insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name)
select current_setting('test.csu')::uuid, auth.uid(), 'Draft ' || g, 'community',
       now() + interval '5 days', now() + interval '5 days 1 hour', 'Quad'
from generate_series(1, 20 - (select count(*)::int from public.events
                               where created_by = auth.uid() and created_at > now() - interval '1 day')) g;
select test_helpers.expect_error(
  $$insert into public.events (university_id, created_by, title, category, starts_at, ends_at, location_name)
    values (current_setting('test.csu')::uuid, auth.uid(), 'One too many', 'community',
            now() + interval '5 days', now() + interval '5 days 1 hour', 'Quad')$$,
  'creators are limited to 20 new events a day', '%20 events a day%');
select test_helpers.reset_actor();

rollback;
