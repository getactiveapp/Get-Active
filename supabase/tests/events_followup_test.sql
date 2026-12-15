-- Phase 4 follow-up: alumni audience, ticket links and member reminder times.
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

-- Fixtures: 50000000-...-0001 Ana (student), 02 Fay (faculty), 03 Sam (staff),
-- 04 Adam (student account + University Admin), 05 Mo (Active Member),
-- 06 Ari (Active Alum), 07 Al (alumni), 08 Gia (plain student
-- account; events.create can't be granted individually), 09 Cal (student who will graduate).
select test_helpers.sign_up('50000000-0000-0000-0000-000000000001', 'ana5.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ana Student"}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000002', 'fay5@centralstate.edu',
  '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000003', 'sam5@centralstate.edu',
  '{"account_type":"staff","display_name":"Sam Staff","job_title":"Rec Center"}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000004', 'adam5.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000005', 'mo5.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Mo Promoter"}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000006', 'ari5@example.com',
  '{"account_type":"alumni","display_name":"Ari Alum","graduation_year":2012}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000007', 'al5@example.com',
  '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000008', 'gia5.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Gia Granted"}', true);
select test_helpers.sign_up('50000000-0000-0000-0000-000000000009', 'cal5.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Cal Senior"}', true);
update public.profiles set account_type = 'active_member' where id = '50000000-0000-0000-0000-000000000005';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = '50000000-0000-0000-0000-000000000005'; -- 5400: paid
update public.profiles set account_type = 'active_alum' where id = '50000000-0000-0000-0000-000000000006';
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '50000000-0000-0000-0000-00000000000%';
insert into public.university_admins (university_id, user_id)
values (current_setting('test.csu')::uuid, '50000000-0000-0000-0000-000000000004');
insert into public.profile_interests (user_id, interest_key)
values ('50000000-0000-0000-0000-000000000007', 'basketball');

create function test_helpers.make_event(p_id uuid, p_actor uuid, p_title text, p_kind text default null)
returns void language plpgsql as $$
begin
  perform test_helpers.act_as(p_actor);
  execute format($f$insert into public.events (id, university_id, created_by, title, category, tags,
                     starts_at, ends_at, location_name, location_address, description, status %s)
                   values (%L, %L, auth.uid(), %L, 'sports', array['basketball'],
                     now() + interval '3 days', now() + interval '3 days 2 hours', 'Quad Lawn', '1 University Way, Wilberforce, OH', 'Audience test event.', 'published' %s)$f$,
                 case when p_kind is null then '' else ', host_kind' end,
                 p_id, current_setting('test.csu'), p_title,
                 case when p_kind is null then '' else ', ' || quote_literal(p_kind) end);
  perform test_helpers.reset_actor();
end $$;
grant execute on function test_helpers.make_event(uuid, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Host kind is decided by the database
-- ---------------------------------------------------------------------------
select test_helpers.make_event('f0000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002', 'Faculty lecture');
select test_helpers.make_event('f0000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000003', 'Staff rec night');
select test_helpers.make_event('f0000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000004', 'Admin homecoming');
select test_helpers.make_event('f0000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000005', 'Promoter party', 'university');
select test_helpers.make_event('f0000000-0000-0000-0000-000000000005', '50000000-0000-0000-0000-000000000006', 'Alum mixer');

select test_helpers.expect(
  (select array_agg(host_kind::text order by id) from public.events where id::text like 'f0000000%')
    = array['university', 'university', 'university', 'member', 'university'],
  'Admin, Faculty, Staff and Active Alum events are school events; Active Member events are member events (1700)');
select test_helpers.act_as('50000000-0000-0000-0000-000000000005');
select test_helpers.expect_error(
  $$update public.events set host_kind = 'university' where id = 'f0000000-0000-0000-0000-000000000004'$$,
  'hosts cannot change who their event is for', '%can''t be changed%');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Who sees what
-- ---------------------------------------------------------------------------
select test_helpers.act_as('50000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  (select array_agg(title order by title) from public.events)
    = array['Admin homecoming', 'Alum mixer', 'Faculty lecture', 'Staff rec night'],
  'alumni see only events made by University Admins, Faculty, Staff and Active Alum');
select test_helpers.expect(
  (select count(*) = 4 from public.search_events()),
  'alumni event search follows the same rule');
select test_helpers.expect(
  (select count(*) = 4 from public.search_events(null, null, null, null, 'popular')),
  'alumni popular list follows the same rule');
select test_helpers.expect(
  (select count(*) = 4 from public.recommended_events()),
  'alumni recommendations skip member events even when the interests match');
select test_helpers.expect(
  (select count(*) = 0 from public.search_campus('party') where kind = 'event')
  and (select count(*) = 1 from public.search_campus('lecture') where kind = 'event')
  and (select count(*) = 1 from public.search_campus('mixer') where kind = 'event'),
  'alumni campus search skips member events');
select test_helpers.expect_error(
  $$insert into public.event_registrations (event_id, user_id, university_id)
    values ('f0000000-0000-0000-0000-000000000004', auth.uid(), current_setting('test.csu')::uuid)$$,
  'alumni cannot RSVP to member events', '%not found%');
insert into public.event_registrations (event_id, user_id, university_id)
values ('f0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid);
select test_helpers.expect(
  (select going_count = 1 from public.events where id = 'f0000000-0000-0000-0000-000000000001'),
  'alumni can RSVP to school events');
insert into public.event_registrations (event_id, user_id, university_id)
values ('f0000000-0000-0000-0000-000000000005', auth.uid(), current_setting('test.csu')::uuid);
select test_helpers.expect(
  (select going_count = 1 from public.events where id = 'f0000000-0000-0000-0000-000000000005'),
  'alumni can RSVP to Active Alum events');
select test_helpers.reset_actor();

select test_helpers.act_as('50000000-0000-0000-0000-000000000006');
select test_helpers.expect(
  (select array_agg(title order by title) from public.events)
    = array['Admin homecoming', 'Alum mixer', 'Faculty lecture', 'Staff rec night'],
  'Active Alum see school events (including their own), not Active Member events');
select test_helpers.reset_actor();
select test_helpers.act_as('50000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  exists (select 1 from public.events where title = 'Alum mixer')
  and not exists (select 1 from public.events where title = 'Promoter party'),
  'regular alumni see Active Alum events but not Active Member events');
select test_helpers.reset_actor();

select test_helpers.act_as('50000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) = 5 from public.events where id::text like 'f0000000%'),
  'students still see every published event');
select test_helpers.expect((select count(*) = 5 from public.search_events()), 'student search unchanged');
select test_helpers.reset_actor();
select test_helpers.act_as('50000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) = 5 from public.events where id::text like 'f0000000%'),
  'staff still see every published event');
select test_helpers.reset_actor();
-- A University Admin who is also an alum still sees everything.
update public.profiles set account_type = 'alumni', graduation_year = 2001
where id = '50000000-0000-0000-0000-000000000004';
select test_helpers.act_as('50000000-0000-0000-0000-000000000004');
select test_helpers.expect((select count(*) = 5 from public.events where id::text like 'f0000000%'),
  'University Admins see every event at their university');
select test_helpers.reset_actor();
update public.profiles set account_type = 'student' where id = '50000000-0000-0000-0000-000000000004';

-- Event images follow the rule too.
select test_helpers.act_as('50000000-0000-0000-0000-000000000005');
insert into storage.objects (bucket_id, name)
values ('event-images', current_setting('test.csu') || '/f0000000-0000-0000-0000-000000000004/cover.jpg');
select test_helpers.reset_actor();
select test_helpers.act_as('50000000-0000-0000-0000-000000000002');
insert into storage.objects (bucket_id, name)
values ('event-images', current_setting('test.csu') || '/f0000000-0000-0000-0000-000000000001/cover.jpg');
select test_helpers.reset_actor();
select test_helpers.act_as('50000000-0000-0000-0000-000000000007');
select test_helpers.expect(
  (select array_agg((storage.foldername(name))[2]) from storage.objects where bucket_id = 'event-images')
    = array['f0000000-0000-0000-0000-000000000001'],
  'alumni cannot load member event images');
select test_helpers.reset_actor();
select test_helpers.act_as('50000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) = 2 from storage.objects where bucket_id = 'event-images'),
  'students load both images');
select test_helpers.reset_actor();

-- A student who graduates stops hearing about member events they RSVP'd to.
select test_helpers.act_as('50000000-0000-0000-0000-000000000009');
insert into public.event_registrations (event_id, user_id, university_id)
values ('f0000000-0000-0000-0000-000000000004', auth.uid(), current_setting('test.csu')::uuid),
       ('f0000000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid);
select test_helpers.reset_actor();
update public.profiles set account_type = 'alumni', graduation_year = 2026
where id = '50000000-0000-0000-0000-000000000009';
select test_helpers.act_as('50000000-0000-0000-0000-000000000005');
update public.events set location_name = 'Warehouse' where id = 'f0000000-0000-0000-0000-000000000004';
select test_helpers.reset_actor();
select test_helpers.act_as('50000000-0000-0000-0000-000000000002');
update public.events set location_name = 'Main Hall' where id = 'f0000000-0000-0000-0000-000000000001';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select array_agg(body) from public.notifications
    where user_id = '50000000-0000-0000-0000-000000000009' and category = 'event_changes')
    = array[(select 'Faculty lecture is now ' || private.format_event_time(starts_at, university_id) || ' at Main Hall.'
             from public.events where id = 'f0000000-0000-0000-0000-000000000001')],
  'change notices only go to people who can still see the event');
update public.events set starts_at = now() + interval '30 minutes', ends_at = now() + interval '2 hours'
where id in ('f0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000004');
update public.event_registrations set created_at = now() - interval '2 days'
where user_id = '50000000-0000-0000-0000-000000000009';
delete from public.notifications;
select private.send_event_reminders(now());
select private.send_event_reminders(now() + interval '31 minutes');
select test_helpers.expect(
  (select array_agg(title order by title) from public.notifications
    where user_id = '50000000-0000-0000-0000-000000000009')
    = array['Faculty lecture is starting', 'Starting soon: Faculty lecture'],
  'reminders only go to people who can still see the event');
select test_helpers.act_as('50000000-0000-0000-0000-000000000009');
select test_helpers.expect(
  not exists (select 1 from public.events where id = 'f0000000-0000-0000-0000-000000000004'),
  'a graduate no longer sees the member event');
select test_helpers.reset_actor();
delete from public.notifications;

-- ---------------------------------------------------------------------------
-- Ticket links
-- ---------------------------------------------------------------------------
select test_helpers.act_as('50000000-0000-0000-0000-000000000005');
update public.events set ticket_url = '  https://posh.vip/e/spring-fling?ref=ga  '
where id = 'f0000000-0000-0000-0000-000000000004';
select test_helpers.expect(
  (select ticket_url = 'https://posh.vip/e/spring-fling?ref=ga' from public.events
    where id = 'f0000000-0000-0000-0000-000000000004'),
  'hosts can add an https ticket link (trimmed)');
select test_helpers.expect_error(
  $$update public.events set ticket_url = 'http://posh.vip/e/x' where id = 'f0000000-0000-0000-0000-000000000004'$$,
  'ticket links must be https', '%https://%');
select test_helpers.expect_error(
  $$update public.events set ticket_url = 'javascript:alert(1)' where id = 'f0000000-0000-0000-0000-000000000004'$$,
  'script links are refused', '%https://%');
select test_helpers.expect_error(
  $$update public.events set ticket_url = 'https://eventbrite.com/' || repeat('a', 500) where id = 'f0000000-0000-0000-0000-000000000004'$$,
  'ticket links are limited to 500 characters', '%500%');
select test_helpers.expect_error(
  $$update public.events set ticket_url = 'https://localhost' where id = 'f0000000-0000-0000-0000-000000000004'$$,
  'ticket links need a real domain', '%https://%');
update public.events set ticket_url = '' where id = 'f0000000-0000-0000-0000-000000000004';
select test_helpers.expect(
  (select ticket_url is null from public.events where id = 'f0000000-0000-0000-0000-000000000004'),
  'clearing the ticket link stores nothing');
select test_helpers.reset_actor();
select test_helpers.expect_error(
  $$update public.events set ticket_url = 'ftp://x.test/a' where id = 'f0000000-0000-0000-0000-000000000004'$$,
  'the https rule is also a table constraint', '%events_ticket_url_https%');

-- ---------------------------------------------------------------------------
-- Reminder times
-- ---------------------------------------------------------------------------
select test_helpers.act_as('50000000-0000-0000-0000-000000000001');
insert into public.event_reminder_preferences (user_id, minutes_before) values (auth.uid(), '{60,1440,60,15}');
select test_helpers.expect(
  (select minutes_before = '{1440,60,15}' from public.event_reminder_preferences where user_id = auth.uid()),
  'members can pick several reminder times (stored sorted, no repeats)');
select test_helpers.expect_error(
  $$update public.event_reminder_preferences set minutes_before = '{30}' where user_id = auth.uid()$$,
  'only the offered reminder times are accepted');
select test_helpers.expect_error(
  $$insert into public.event_reminder_preferences (user_id, minutes_before)
    values ('50000000-0000-0000-0000-000000000003', '{}')$$,
  'members cannot change someone else''s reminder times');
select test_helpers.expect_error(
  $$select count(*) from private.event_reminder_deliveries$$,
  'members cannot read the reminder ledger');
select test_helpers.reset_actor();
select test_helpers.act_as('50000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) = 0 from public.event_reminder_preferences),
  'members only see their own reminder times');
select test_helpers.reset_actor();

-- Ana (1 day, 1 hour, 15 min) and Sam (default: 1 hour) go to Staff rec night.
update public.events set starts_at = now() + interval '23 hours', ends_at = now() + interval '25 hours'
where id = 'f0000000-0000-0000-0000-000000000002';
insert into public.event_registrations (event_id, user_id, university_id, created_at)
values ('f0000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, now() - interval '3 days'),
       ('f0000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000004', current_setting('test.csu')::uuid, now() - interval '3 days');
select test_helpers.expect(private.send_event_reminders(now()) = 1, '1 day before: only members who chose it');
select test_helpers.expect(
  exists (select 1 from public.notifications where user_id = '50000000-0000-0000-0000-000000000001'
            and title = 'Coming up: Staff rec night'),
  'the 1-day reminder says "Coming up"');
select test_helpers.expect(private.send_event_reminders(now() + interval '1 hour') = 0, 'nothing more until the next time');
select test_helpers.expect(private.send_event_reminders(now() + interval '22 hours 5 minutes') = 2,
  '1 hour before: Ana and the default-setting member');
select test_helpers.expect(private.send_event_reminders(now() + interval '22 hours 6 minutes') = 0,
  'each reminder is sent once');
select test_helpers.expect(private.send_event_reminders(now() + interval '22 hours 46 minutes') = 1,
  '15 minutes before: only Ana');
select test_helpers.expect(private.send_event_reminders(now() + interval '23 hours') = 2,
  'at start: everyone going');
select test_helpers.expect(private.send_event_reminders(now() + interval '23 hours 1 minute') = 0,
  'the at-start notice is sent once');
select test_helpers.expect(
  (select count(*) = 4 from public.notifications where user_id = '50000000-0000-0000-0000-000000000001'),
  'three chosen reminders plus the start notice, no duplicates');

-- Catch-up after a reschedule: several times due at once send only the closest.
update public.events set starts_at = now() + interval '40 minutes', ends_at = now() + interval '2 hours'
where id = 'f0000000-0000-0000-0000-000000000002';
delete from public.notifications;
select test_helpers.expect(private.send_event_reminders(now()) = 2,
  'after a reschedule, reminders fire again for the new time');
select test_helpers.expect(
  (select count(*) = 1 from public.notifications where user_id = '50000000-0000-0000-0000-000000000001'
     and title = 'Starting soon: Staff rec night'),
  'when 1 day and 1 hour are both due, only one reminder is sent');
select test_helpers.expect(private.send_event_reminders(now() + interval '26 minutes') = 1,
  'the 15-minute reminder still follows');

-- Registering after a reminder moment doesn't trigger an instant reminder.
select test_helpers.act_as('50000000-0000-0000-0000-000000000003');
insert into public.event_registrations (event_id, user_id, university_id)
values ('f0000000-0000-0000-0000-000000000002', auth.uid(), current_setting('test.csu')::uuid);
select test_helpers.reset_actor();
select test_helpers.expect(private.send_event_reminders(now() + interval '27 minutes') = 0,
  'a late RSVP gets no early reminder');
select test_helpers.expect(private.send_event_reminders(now() + interval '40 minutes') = 3,
  'but still gets the at-start notice');

-- Ledger rows go with the registration (a fresh RSVP is a fresh start).
select test_helpers.expect(
  (select count(*) > 0 from private.event_reminder_deliveries where user_id = '50000000-0000-0000-0000-000000000001'),
  'deliveries are recorded');
delete from public.event_registrations where user_id = '50000000-0000-0000-0000-000000000001'
  and event_id = 'f0000000-0000-0000-0000-000000000002';
select test_helpers.expect(
  not exists (select 1 from private.event_reminder_deliveries where user_id = '50000000-0000-0000-0000-000000000001'),
  'cancelling an RSVP clears its reminder records');

-- Moved closer after you RSVP'd: you're reminded for the new time (1600).
insert into public.event_registrations (event_id, user_id, university_id, created_at)
values ('f0000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000003',
        current_setting('test.csu')::uuid, now() - interval '10 minutes');
select test_helpers.act_as('50000000-0000-0000-0000-000000000004');
update public.events set starts_at = now() + interval '30 minutes', ends_at = now() + interval '2 hours',
                         rescheduled_at = now() - interval '1 year'
where id = 'f0000000-0000-0000-0000-000000000003';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select rescheduled_at = now() from public.events where id = 'f0000000-0000-0000-0000-000000000003'),
  'the database records when the start time moved (clients can''t set it)');
select test_helpers.expect(private.send_event_reminders(now()) = 1,
  'members who RSVP''d before a reschedule still get the reminder for the new time');
select test_helpers.expect(
  exists (select 1 from public.notifications where user_id = '50000000-0000-0000-0000-000000000003'
            and title = 'Starting soon: Admin homecoming'),
  'the reminder names the moved event');

rollback;
