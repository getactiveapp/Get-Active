-- 5500-5700: Phase 13 security / privacy / safety (reports for events and HYPE MAN replies,
-- moderation actions and suspensions, blocking everywhere, data export, merged policies).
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
create function test_helpers.sign_up(p_id uuid, p_email text, p_meta jsonb)
returns void language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (p_id, p_email, now(),
          p_meta || jsonb_build_object('university_id', (select id::text from public.universities where slug = 'central-state')));
end $$;
create function test_helpers.has_perm(p text) returns boolean language sql as $$
  select exists (select 1 from public.my_permissions() m where m.permission = p);
$$;
grant usage on schema test_helpers to anon, authenticated;
grant execute on all functions in schema test_helpers to anon, authenticated;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);

-- 1 Ana, 2 Bea, 3 Cy, 4 Dee (students), 5 Adam (University Admin), 6 Mo (Active Member host),
-- 7 Fay (faculty)
select test_helpers.sign_up('93000000-0000-0000-0000-000000000001', 'ana13.csu@centralstate.edu', '{"account_type":"student","display_name":"Ana Student","graduation_year":2028}');
select test_helpers.sign_up('93000000-0000-0000-0000-000000000002', 'bea13.csu@centralstate.edu', '{"account_type":"student","display_name":"Bea Student","graduation_year":2028}');
select test_helpers.sign_up('93000000-0000-0000-0000-000000000003', 'cy13.csu@centralstate.edu', '{"account_type":"student","display_name":"Cy Student","graduation_year":2027}');
select test_helpers.sign_up('93000000-0000-0000-0000-000000000004', 'dee13.csu@centralstate.edu', '{"account_type":"student","display_name":"Dee Student","graduation_year":2027}');
select test_helpers.sign_up('93000000-0000-0000-0000-000000000005', 'adam13.csu@centralstate.edu', '{"account_type":"student","display_name":"Adam Admin"}');
select test_helpers.sign_up('93000000-0000-0000-0000-000000000006', 'mo13.csu@centralstate.edu', '{"account_type":"student","display_name":"Mo Host"}');
select test_helpers.sign_up('93000000-0000-0000-0000-000000000007', 'fay13@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}');
update public.profiles set account_type = 'active_member' where id = '93000000-0000-0000-0000-000000000006';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
values ('93000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, 'sub_testpaid_p13mo');
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '93000000-0000-0000-0000-0000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, '93000000-0000-0000-0000-000000000005');

insert into public.events (id, university_id, created_by, title, description, category, tags, starts_at, ends_at,
                           location_name, location_address, status, host_kind)
values
  ('93e00000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, '93000000-0000-0000-0000-000000000006',
   'Rooftop Party', 'Music on the roof of Hall B all night.', 'lifestyle', '{music}', now() + interval '2 days', now() + interval '2 days 3 hours',
   'Hall B', '2 Main St', 'published', 'member'),
  ('93e00000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, '93000000-0000-0000-0000-000000000006',
   'Game Night', 'Board games in the lounge for everyone.', 'community', '{games}', now() + interval '3 days', now() + interval '3 days 2 hours',
   'Lounge', '3 Main St', 'published', 'member'),
  ('93e00000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, '93000000-0000-0000-0000-000000000007',
   'Library Tour', 'A tour of the main library for new students.', 'academics', '{}', now() + interval '4 days', now() + interval '4 days 1 hour',
   'Library', '4 Main St', 'published', 'university');
-- Cy signed up for the Rooftop Party before anyone reported it.
insert into public.event_registrations (event_id, user_id, university_id) values
  ('93e00000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid);

-- ---------------------------------------------------------------------------
-- Event reports and the 3-report auto-hide
-- ---------------------------------------------------------------------------
select test_helpers.act_as('93000000-0000-0000-0000-000000000006');
select test_helpers.expect_error($q$select public.report_content('spam', p_event_id => '93e00000-0000-0000-0000-000000000001')$q$,
  'Hosts cannot report their own event');
select test_helpers.expect_error($q$update public.events set under_review_at = now() where id = '93e00000-0000-0000-0000-000000000002'$q$,
  'Hosts cannot mark their event as under review themselves');

select test_helpers.act_as('93000000-0000-0000-0000-000000000001');
select public.report_content('violence', p_event_id => '93e00000-0000-0000-0000-000000000001', p_details => 'Flyer says bring fireworks');
select test_helpers.expect_error($q$select public.report_content('spam', p_event_id => '93e00000-0000-0000-0000-000000000001')$q$,
  'A member has one open report per event');
select test_helpers.expect_error($q$select public.report_content('spam', p_event_id => '93e00000-0000-0000-0000-000000000001', p_user_id => '93000000-0000-0000-0000-000000000006')$q$,
  'A report has exactly one target');
select test_helpers.act_as('93000000-0000-0000-0000-000000000002');
select public.report_content('violence', p_event_id => '93e00000-0000-0000-0000-000000000001');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select under_review_at is null from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'Two reports do not hide an event');
select test_helpers.act_as('93000000-0000-0000-0000-000000000004');
select public.report_content('harassment', p_event_id => '93e00000-0000-0000-0000-000000000001');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select under_review_at is not null from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'The third member''s report puts the event under review');
select test_helpers.expect(
  exists (select 1 from public.notifications where user_id = '93000000-0000-0000-0000-000000000006'
           and category = 'event_changes'),
  'The host is told the event is under review');
select test_helpers.expect(
  exists (select 1 from public.audit_log where action = 'event.under_review'
           and target_id = '93e00000-0000-0000-0000-000000000001'),
  'Auto-hiding is in the audit log');

select test_helpers.act_as('93000000-0000-0000-0000-000000000002');
select test_helpers.expect(
  not exists (select 1 from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'An event under review disappears for members who did not sign up');
select test_helpers.expect_error($q$insert into public.event_registrations (event_id, user_id, university_id) values ('93e00000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid)$q$,
  'Nobody new can sign up while an event is under review');
select test_helpers.act_as('93000000-0000-0000-0000-000000000003');
select test_helpers.expect(
  exists (select 1 from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'Members who already signed up still see the event');
select test_helpers.act_as('93000000-0000-0000-0000-000000000006');
select test_helpers.expect(
  exists (select 1 from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'The host still sees the event');

-- ---------------------------------------------------------------------------
-- The moderation queue
-- ---------------------------------------------------------------------------
select test_helpers.act_as('93000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select * from public.list_open_reports()$q$, 'Members cannot read the moderation queue');
select test_helpers.expect_error($q$select public.moderate_report((select id from public.content_reports limit 1), 'dismiss')$q$,
  'Members cannot moderate');
select test_helpers.act_as('93000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  (select report_count = 3 and target_kind = 'event' and event_title = 'Rooftop Party' and post_under_review
     and cardinality(report_ids) = 3
     from public.list_open_reports() where event_id = '93e00000-0000-0000-0000-000000000001'),
  'University Admins see the event once, with 3 reports and its hidden state');
select test_helpers.expect(
  exists (select 1 from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'University Admins can open an event under review');
select set_config('test.r1', (select report_ids[1]::text from public.list_open_reports()
                              where event_id = '93e00000-0000-0000-0000-000000000001'), false);
select test_helpers.expect_error($q$select public.moderate_report(current_setting('test.r1')::uuid, 'warn')$q$,
  'Actions other than dismiss need a reason');
select test_helpers.expect_error($q$select public.moderate_report(current_setting('test.r1')::uuid, 'remove_post', 'Not a post')$q$,
  'Remove post only applies to post reports');
select test_helpers.expect(
  public.moderate_report(current_setting('test.r1')::uuid, 'dismiss') = 3,
  'Dismissing closes all 3 reports about the event');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select under_review_at is null from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'Dismissing puts the event back');
select test_helpers.expect(
  (select count(*) = 3 from public.notifications where user_id in
     ('93000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000002', '93000000-0000-0000-0000-000000000004')
     and category = 'account' and title = 'Thanks for your report'),
  'Each reporter is told the outcome');
select test_helpers.expect(
  exists (select 1 from public.audit_log where action = 'report.dismiss'),
  'The decision is audited');

-- Cancel an event from a report.
select test_helpers.act_as('93000000-0000-0000-0000-000000000001');
select public.report_content('spam', p_event_id => '93e00000-0000-0000-0000-000000000002', p_details => 'Asks for Venmo up front');
select test_helpers.act_as('93000000-0000-0000-0000-000000000005');
select public.moderate_report((select report_ids[1] from public.list_open_reports()
                               where event_id = '93e00000-0000-0000-0000-000000000002'),
                              'cancel_event', 'Collecting money off-platform');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select status = 'cancelled' and cancellation_reason like 'Cancelled by a University Admin:%'
     from public.events where id = '93e00000-0000-0000-0000-000000000002'),
  'A University Admin can cancel an event from a report, with the reason shown');

-- ---------------------------------------------------------------------------
-- Member reports, warnings and suspensions
-- ---------------------------------------------------------------------------
select test_helpers.act_as('93000000-0000-0000-0000-000000000004');
select test_helpers.expect(test_helpers.has_perm('posts.interact') and test_helpers.has_perm('events.register'),
  'Before a suspension Dee can interact and sign up');
select test_helpers.act_as('93000000-0000-0000-0000-000000000002');
select public.report_content('harassment', p_user_id => '93000000-0000-0000-0000-000000000004', p_details => 'Keeps messaging me');
select test_helpers.act_as('93000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$select public.moderate_report((select report_ids[1] from public.list_open_reports() where reported_user_id = '93000000-0000-0000-0000-000000000004'), 'warn', 'Stop contacting', 2)$q$,
  'Suspensions are 1, 3, 7 or 30 days, or until lifted');
select public.moderate_report((select report_ids[1] from public.list_open_reports()
                               where reported_user_id = '93000000-0000-0000-0000-000000000004'),
                              'warn', 'Harassing another member', 3);
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 1 and bool_and(lifted_at is null and ends_at > now() + interval '2 days')
     from public.member_suspensions where user_id = '93000000-0000-0000-0000-000000000004'),
  'Warn + 3 days creates a 3-day suspension');
select test_helpers.expect(
  exists (select 1 from public.audit_log where action = 'member.suspended'),
  'Suspensions are audited');

select test_helpers.act_as('93000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  not test_helpers.has_perm('posts.interact') and test_helpers.has_perm('events.register')
  and test_helpers.has_perm('events.view'),
  'A suspended member can still browse and sign up but cannot interact');
select test_helpers.expect(
  (public.my_account_standing() ->> 'suspended')::boolean
  and public.my_account_standing() ->> 'reason' = 'Harassing another member',
  'The member sees their suspension and the reason');
select test_helpers.expect(
  (select count(*) = 1 from public.member_suspensions),
  'Members see only their own suspensions');
select test_helpers.expect_error($q$update public.member_suspensions set lifted_at = now(), lift_note = 'me'$q$,
  'Members cannot lift their own suspension');

select test_helpers.act_as('93000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$select public.moderation_suspend_member('93000000-0000-0000-0000-000000000004', 7, 'Again please')$q$,
  'A member cannot be suspended twice at once');
select test_helpers.expect_error($q$select public.moderation_suspend_member('93000000-0000-0000-0000-000000000005', 7, 'Myself test')$q$,
  'Admins cannot suspend themselves');
select test_helpers.expect_error($q$select public.moderation_suspend_member('93000000-0000-0000-0000-000000000001', 7, 'x')$q$,
  'A suspension needs a real reason');
select test_helpers.expect(
  (select count(*) = 1 from public.moderation_suspensions(false)),
  'Admins list current suspensions');
select test_helpers.expect_error($q$select public.moderation_lift_suspension((select id from public.member_suspensions limit 1), '')$q$,
  'Lifting needs a note');
select public.moderation_lift_suspension((select id from public.member_suspensions limit 1), 'Talked it through');
select test_helpers.act_as('93000000-0000-0000-0000-000000000004');
select test_helpers.expect(test_helpers.has_perm('posts.interact')
  and not (public.my_account_standing() ->> 'suspended')::boolean,
  'Lifting restores everything');

select test_helpers.act_as('93000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select public.moderation_suspend_member('93000000-0000-0000-0000-000000000004', 1, 'Not my call')$q$,
  'Members cannot suspend others');

-- ---------------------------------------------------------------------------
-- HYPE MAN reply reports
-- ---------------------------------------------------------------------------
select test_helpers.reset_actor();
insert into public.hype_man_conversations (id, user_id, university_id, title)
values ('93c00000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, 'Tonight');
insert into public.hype_man_messages (id, conversation_id, user_id, role, content, created_at) values
  ('93d00000-0000-0000-0000-000000000001', '93c00000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000001', 'user', 'What is fun tonight?', now() - interval '1 minute'),
  ('93d00000-0000-0000-0000-000000000002', '93c00000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000001', 'assistant', 'Something rude and wrong.', now());
select test_helpers.act_as('93000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select public.report_content('hate', p_details => 'Rude', p_hype_man_message_id => '93d00000-0000-0000-0000-000000000002')$q$,
  'Members cannot report someone else''s HYPE MAN reply');
select test_helpers.act_as('93000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$select public.report_content('hate', p_details => 'Rude', p_hype_man_message_id => '93d00000-0000-0000-0000-000000000001')$q$,
  'Only HYPE MAN replies can be reported, not the member''s own question');
select public.report_content('hate', p_hype_man_message_id => '93d00000-0000-0000-0000-000000000002', p_details => 'Rude');
select test_helpers.act_as('93000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  (select target_kind = 'hype_man_reply' and post_excerpt like 'Something rude%'
     and context_excerpt like '%What is fun tonight?%'
     from public.list_open_reports() where hype_man_message_id = '93d00000-0000-0000-0000-000000000002'),
  'Admins see the reported reply with the question that led to it');
select test_helpers.act_as('93000000-0000-0000-0000-000000000001');
delete from public.hype_man_conversations where id = '93c00000-0000-0000-0000-000000000001';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select status = 'dismissed' and context_excerpt is null and post_excerpt is null
     from public.content_reports where target_kind = 'hype_man_reply'),
  'Deleting the chat clears the member''s question from the report and closes it');

-- ---------------------------------------------------------------------------
-- Blocking everywhere
-- ---------------------------------------------------------------------------
select test_helpers.act_as('93000000-0000-0000-0000-000000000003');
insert into public.user_blocks (blocker_id, blocked_id, university_id)
values (auth.uid(), '93000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid);
select test_helpers.expect(
  exists (select 1 from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'Cy keeps seeing an event they signed up for after blocking its host');
select test_helpers.expect(
  not exists (select 1 from public.profiles where id = '93000000-0000-0000-0000-000000000006'),
  'Cy no longer sees the blocked host''s profile');
select test_helpers.act_as('93000000-0000-0000-0000-000000000006');
select test_helpers.expect(
  not exists (select 1 from public.profiles where id = '93000000-0000-0000-0000-000000000003'),
  'Blocking works both ways: the host no longer sees Cy''s profile');
select test_helpers.expect(
  not exists (select 1 from public.event_registrations where user_id = '93000000-0000-0000-0000-000000000003'),
  'The host''s sign-up list leaves out a member who blocked them');

select test_helpers.act_as('93000000-0000-0000-0000-000000000002');
insert into public.user_blocks (blocker_id, blocked_id, university_id)
values (auth.uid(), '93000000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid);
select test_helpers.expect(
  not exists (select 1 from public.events where id = '93e00000-0000-0000-0000-000000000001'),
  'Member-hosted events of a blocked member disappear');
select test_helpers.expect(
  exists (select 1 from public.events where id = '93e00000-0000-0000-0000-000000000003'),
  'University events stay visible regardless of blocks');
select test_helpers.expect_error($q$insert into public.event_registrations (event_id, user_id, university_id) values ('93e00000-0000-0000-0000-000000000001', auth.uid(), current_setting('test.csu')::uuid)$q$,
  'Members cannot sign up for a blocked member''s event');
select test_helpers.expect(
  not exists (select 1 from public.profile_interests where user_id = '93000000-0000-0000-0000-000000000006'),
  'Blocked members'' interests are hidden too');

select test_helpers.act_as('93000000-0000-0000-0000-000000000005');
select test_helpers.expect(
  exists (select 1 from public.event_registrations where user_id = '93000000-0000-0000-0000-000000000003'
            and event_id = '93e00000-0000-0000-0000-000000000001'),
  'University Admins still see every sign-up');

-- ---------------------------------------------------------------------------
-- Download my data
-- ---------------------------------------------------------------------------
select test_helpers.act_as_anon();
select test_helpers.expect_error($q$select public.export_my_data()$q$, 'Visitors cannot export data');
select test_helpers.act_as('93000000-0000-0000-0000-000000000003');
select set_config('test.export', public.export_my_data()::text, false);
select test_helpers.expect(
  (current_setting('test.export')::jsonb #>> '{account,email}') = 'cy13.csu@centralstate.edu'
  and (current_setting('test.export')::jsonb -> 'blocked_members' -> 0 ->> 'member') = 'Mo Host'
  and jsonb_array_length(current_setting('test.export')::jsonb -> 'event_signups') = 1,
  'The export holds the member''s account, sign-ups and blocks');
select test_helpers.expect(
  position('sub_testpaid' in current_setting('test.export')) = 0
  and position('93000000-0000-0000-0000-000000000006' in current_setting('test.export')) = 0,
  'The export never includes other members'' ids');
select public.export_my_data(); select public.export_my_data(); select public.export_my_data(); select public.export_my_data();
select test_helpers.expect_error($q$select public.export_my_data()$q$, 'Exports are limited to 5 a day', '%5 times a day%');

-- ---------------------------------------------------------------------------
-- Merged policies keep the same access; FK indexes exist
-- ---------------------------------------------------------------------------
select test_helpers.act_as_anon();
select test_helpers.expect(exists (select 1 from public.universities where slug = 'central-state'),
  'Visitors still see active universities');
select test_helpers.expect(exists (select 1 from public.university_email_rules),
  'Visitors still see email rules for sign-up');
select test_helpers.act_as('93000000-0000-0000-0000-000000000001');
select test_helpers.expect(not exists (select 1 from public.university_admins),
  'Members do not see who the admins are');
select test_helpers.expect_error($q$insert into public.university_email_rules (university_id, account_type, domain) values (current_setting('test.csu')::uuid, 'student', 'evil.edu')$q$,
  'Members cannot add email rules');
select test_helpers.act_as('93000000-0000-0000-0000-000000000005');
select test_helpers.expect(exists (select 1 from public.university_admins where user_id = '93000000-0000-0000-0000-000000000005'),
  'Admins see their university''s admins');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) = 5 from pg_indexes where schemaname = 'public' and indexname in
     ('alumni_memberships_ended_by_idx', 'alumni_memberships_granted_by_idx', 'organization_contacts_reviewed_by_idx',
      'organization_contacts_submitted_by_idx', 'organization_limit_overrides_user_idx')),
  'Foreign keys are indexed');

rollback;
