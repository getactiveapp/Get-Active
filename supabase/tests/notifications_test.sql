
-- 5000-5200: Phase 12 notifications & engagement (push devices, preferences, quiet hours, outbox,
-- dispatcher against a recorded pg_net stand-in, announcements, post notifications, HYPE MAN picks).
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

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);
insert into public.universities (slug, name, timezone, latitude, longitude)
values ('other-n', 'Other Notify University', 'America/Chicago', 40.0, -83.0);
select set_config('test.other', (select id::text from public.universities where slug = 'other-n'), false);

-- 01 Stu student, 02 Fay faculty, 03 Sam staff, 04 Ada staff + University Admin, 05 Al alumni,
-- 06 Olga alumni at another school, 07 Ben student
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000001', 'stu-n.csu@centralstate.edu', '{"account_type":"student","display_name":"Stu Student"}', true);
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000002', 'fay-n@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000003', 'sam-n@centralstate.edu', '{"account_type":"staff","display_name":"Sam Staff","job_title":"Dining"}', true);
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000004', 'ada-n@centralstate.edu', '{"account_type":"staff","display_name":"Ada Admin","job_title":"Dean"}', true);
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000005', 'al-n@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000006', 'olga-n@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2015,'university_id', current_setting('test.other')), true);
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000007', 'ben-n.csu@centralstate.edu', '{"account_type":"student","display_name":"Ben Student"}', true);
update public.profiles set verification_status = 'verified', verified_at = now() where id::text like 'b3000000-%';
insert into public.university_admins (university_id, user_id) values (current_setting('test.csu')::uuid, 'b3000000-0000-0000-0000-000000000004');

create function test_helpers.outbox(p_user uuid) returns setof private.push_outbox language sql security definer as $$
  select * from private.push_outbox where user_id = p_user order by id;
$$;
create function test_helpers.notify(p_user uuid, p_category public.notification_category, p_title text, p_body text, p_data jsonb default '{}')
returns uuid language plpgsql security definer as $$
begin
  perform private.notify(p_user, p_category, p_title, p_body, p_data);
  return (select id from public.notifications where user_id = p_user and title = p_title and body = p_body limit 1);
end $$;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Devices (5000)
-- ---------------------------------------------------------------------------
select test_helpers.denied(null, $$select public.register_push_token('ExponentPushToken[aaaaaaaaaaaa]', 'ios')$$,
  'Signed-out visitors can''t register a device');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000001');
select public.register_push_token('ExponentPushToken[stuphone1234]', 'ios');
select test_helpers.expect((select count(*) from public.push_tokens) = 1, 'A member registers their phone');
select test_helpers.expect_error($$select public.register_push_token('not-a-token', 'ios')$$, 'Malformed tokens are rejected', '%valid push token%');
select test_helpers.expect_error($$select public.register_push_token('ExponentPushToken[stuphone9999]', 'web')$$, 'Only ios / android', '%Platform%');
select test_helpers.expect_error($$insert into public.push_tokens (user_id, token, platform) values (auth.uid(), 'ExponentPushToken[sneakysneaky]', 'ios')$$,
  'Devices can''t be inserted directly');
select test_helpers.expect_error($$update public.push_tokens set disabled_at = null$$, 'Devices can''t be edited directly');
select public.register_push_token('ExponentPushToken[stuphone1234]', 'ios');
select test_helpers.expect((select count(*) from public.push_tokens) = 1, 'Registering the same phone again doesn''t duplicate it');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000007');
select public.register_push_token('ExponentPushToken[benphone1234]', 'android');
select test_helpers.expect((select count(*) from public.push_tokens) = 1, 'Members only see their own devices');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Enqueue, preferences, quiet hours (5000)
-- ---------------------------------------------------------------------------
select set_config('test.n1', test_helpers.notify('b3000000-0000-0000-0000-000000000001', 'event_changes', 'Event updated', 'Jazz Night is now Fri at Paul Robeson Hall.',
  '{"route":"/events/00000000-0000-4000-8000-000000000001","event_id":"00000000-0000-4000-8000-000000000001","latitude":39.7}')::text, false);
select test_helpers.expect((select count(*) = 1 and bool_and(status = 'pending') from test_helpers.outbox('b3000000-0000-0000-0000-000000000001')),
  'A new notification is queued for the member''s phone');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000001');
insert into public.notification_preferences (user_id, category, in_app_enabled, push_enabled) values (auth.uid(), 'posts', true, false);
insert into public.notification_settings (user_id, quiet_hours_enabled, quiet_start, quiet_end) values (auth.uid(), false, '22:00', '07:00');
select test_helpers.expect_error($$insert into public.notification_settings (user_id) values ('b3000000-0000-0000-0000-000000000007')$$, 'Members can''t write someone else''s settings');
select test_helpers.expect_error($$update public.notification_settings set quiet_start = '07:00', quiet_end = '07:00'$$, 'Quiet hours need a real window');
select test_helpers.reset_actor();
select test_helpers.notify('b3000000-0000-0000-0000-000000000001', 'posts', 'New post from Fay', 'hello');
select test_helpers.expect((select count(*) from test_helpers.outbox('b3000000-0000-0000-0000-000000000001')) = 1, 'Push switched off for a category: in-app only');
select test_helpers.expect((select count(*) from public.notifications where user_id = 'b3000000-0000-0000-0000-000000000001' and category = 'posts') = 1, '... the in-app notification still arrives');
-- Quiet hours that cover right now (campus time).
update public.notification_settings set quiet_hours_enabled = true,
  quiet_start = date_trunc('minute', (now() at time zone 'America/New_York')::time - interval '1 hour'),
  quiet_end = date_trunc('minute', (now() at time zone 'America/New_York')::time + interval '1 hour')
where user_id = 'b3000000-0000-0000-0000-000000000001';
select test_helpers.notify('b3000000-0000-0000-0000-000000000001', 'university_announcements', 'Snow day', 'Classes are cancelled.');
select test_helpers.notify('b3000000-0000-0000-0000-000000000001', 'event_reminders', 'Starting soon', 'Jazz Night starts in 1 hour.');
select test_helpers.expect((select status = 'pending' and not_before > now() + interval '50 minutes'
  from test_helpers.outbox('b3000000-0000-0000-0000-000000000001') where category = 'university_announcements'), 'Quiet hours hold a push until they end');
select test_helpers.expect((select status = 'skipped' and error = 'quiet_hours'
  from test_helpers.outbox('b3000000-0000-0000-0000-000000000001') where category = 'event_reminders'), 'Time-sensitive reminders in quiet hours stay in-app only');
update public.notification_settings set quiet_hours_enabled = false, push_enabled = false where user_id = 'b3000000-0000-0000-0000-000000000001';
select test_helpers.notify('b3000000-0000-0000-0000-000000000001', 'event_changes', 'Event cancelled', 'x');
select test_helpers.expect((select count(*) from test_helpers.outbox('b3000000-0000-0000-0000-000000000001')) = 3, 'Master push switch off: nothing queued');
update public.notification_settings set push_enabled = true where user_id = 'b3000000-0000-0000-0000-000000000001';
select test_helpers.expect(private.quiet_hours_end('b3000000-0000-0000-0000-000000000007') is null, 'No settings row means no quiet hours');

-- ---------------------------------------------------------------------------
-- Dispatcher (5000) against the recorded pg_net stand-in
-- ---------------------------------------------------------------------------
select set_config('test.n2', test_helpers.notify('b3000000-0000-0000-0000-000000000007', 'account', 'Your post was removed', 'Reason: harassment report from a classmate', '{"route":"/profile"}')::text, false);
select private.dispatch_push();
select test_helpers.expect((select count(*) from net.http_request_queue where url = 'https://exp.host/--/api/v2/push/send') = 1,
  'Due pushes go to the Expo push service in one batch');
select set_config('test.req', (select max(id)::text from net.http_request_queue), false);
select test_helpers.expect((select jsonb_array_length(body) = 2 from net.http_request_queue where id = current_setting('test.req')::bigint),
  'The batch has both due pushes (the held one waits)');
select test_helpers.expect((select bool_and((m -> 'data') - 'route' - 'notification_id' = '{}'::jsonb)
                            and bool_and(m::text not like '%latitude%') and bool_and(m::text not like '%event_id%')
  from net.http_request_queue q, jsonb_array_elements(q.body) m where q.id = current_setting('test.req')::bigint),
  'Push data carries only the route and notification id (no location or ids from the notification)');
select test_helpers.expect((select m ->> 'body' = 'Open Get Active for the details.' and m::text not like '%harassment%'
  from net.http_request_queue q, jsonb_array_elements(q.body) m
  where q.id = current_setting('test.req')::bigint and m ->> 'to' = 'ExponentPushToken[benphone1234]'),
  'Account pushes don''t show reasons on the lock screen');
select test_helpers.expect((select m ->> 'body' like 'Jazz Night is now%'
  from net.http_request_queue q, jsonb_array_elements(q.body) m
  where q.id = current_setting('test.req')::bigint and m ->> 'to' = 'ExponentPushToken[stuphone1234]'),
  'Event change pushes show the change');
select test_helpers.expect((select count(*) from private.push_outbox where status = 'sending') = 2, 'Sent rows wait for Expo''s answer');
select private.dispatch_push();
select test_helpers.expect((select count(*) from net.http_request_queue) = 1, 'Nothing is sent twice while waiting');
-- Expo answers: Stu ok, Ben's phone is gone.
insert into net._http_response (id, status_code, content)
select current_setting('test.req')::bigint, 200, jsonb_build_object('data', jsonb_agg(
  case when m ->> 'to' = 'ExponentPushToken[stuphone1234]' then '{"status":"ok","id":"ticket-stu-1"}'::jsonb
       else '{"status":"error","message":"not registered","details":{"error":"DeviceNotRegistered"}}'::jsonb end
  order by ord))::text
from net.http_request_queue q, jsonb_array_elements(q.body) with ordinality as x(m, ord) where q.id = current_setting('test.req')::bigint;
select private.dispatch_push();
select test_helpers.expect((select status = 'sent' and ticket_id = 'ticket-stu-1' from private.push_outbox where notification_id = current_setting('test.n1')::uuid),
  'An accepted push is marked sent with its ticket');
select test_helpers.expect((select status = 'failed' and error = 'DeviceNotRegistered' from private.push_outbox where notification_id = current_setting('test.n2')::uuid),
  'A push to an uninstalled app is marked failed');
select test_helpers.expect((select disabled_at is not null and disabled_reason = 'DeviceNotRegistered' from public.push_tokens where token = 'ExponentPushToken[benphone1234]'),
  '... and that device is turned off');
select test_helpers.notify('b3000000-0000-0000-0000-000000000007', 'event_changes', 'Event updated', 'x');
select test_helpers.expect((select count(*) from test_helpers.outbox('b3000000-0000-0000-0000-000000000007')) = 1, 'Turned-off devices get nothing new');
-- Receipts after 15 minutes: missing APNs credentials.
update private.push_outbox set sent_at = now() - interval '20 minutes' where status = 'sent';
select private.dispatch_push();
select set_config('test.rreq', (select max(id)::text from net.http_request_queue where url like '%getReceipts'), false);
select test_helpers.expect((select body -> 'ids' = '["ticket-stu-1"]'::jsonb from net.http_request_queue where id = current_setting('test.rreq')::bigint),
  'Receipts are requested for accepted tickets');
insert into net._http_response (id, status_code, content) values (current_setting('test.rreq')::bigint, 200,
  '{"data":{"ticket-stu-1":{"status":"error","message":"no credentials","details":{"error":"InvalidCredentials"}}}}');
select private.dispatch_push();
select test_helpers.expect((select status = 'failed' and error = 'InvalidCredentials' from private.push_outbox where notification_id = current_setting('test.n1')::uuid),
  'Missing APNs / FCM credentials are recorded as a failure, not as delivered');
select test_helpers.expect((select disabled_at is null from public.push_tokens where token = 'ExponentPushToken[stuphone1234]'),
  '... without turning off the device');
-- Transient failure: retried, then a good receipt.
select set_config('test.n3', test_helpers.notify('b3000000-0000-0000-0000-000000000001', 'university_announcements', 'Library hours', 'Open late this week.')::text, false);
select private.dispatch_push();
select set_config('test.req3', (select max(id)::text from net.http_request_queue where url like '%push/send'), false);
insert into net._http_response (id, status_code, content) values (current_setting('test.req3')::bigint, 503, 'unavailable');
select private.dispatch_push();
select test_helpers.expect((select status = 'pending' and attempts = 1 and error = 'http_503' and not_before > now()
  from private.push_outbox where notification_id = current_setting('test.n3')::uuid), 'A 503 from Expo is retried later');
update private.push_outbox set not_before = now() where notification_id = current_setting('test.n3')::uuid;
select private.dispatch_push();
select set_config('test.req4', (select max(id)::text from net.http_request_queue where url like '%push/send'), false);
insert into net._http_response (id, status_code, content) values (current_setting('test.req4')::bigint, 200, '{"data":[{"status":"ok","id":"ticket-stu-3"}]}');
select private.dispatch_push();
update private.push_outbox set sent_at = now() - interval '20 minutes' where status = 'sent';
select private.dispatch_push();
select set_config('test.rreq2', (select max(id)::text from net.http_request_queue where url like '%getReceipts'), false);
insert into net._http_response (id, status_code, content) values (current_setting('test.rreq2')::bigint, 200, '{"data":{"ticket-stu-3":{"status":"ok"}}}');
select private.dispatch_push();
select test_helpers.expect((select status = 'delivered' and attempts = 2 from private.push_outbox where notification_id = current_setting('test.n3')::uuid),
  'After a retry the push is delivered (receipt ok)');
-- Read in the app before quiet hours ended: not pushed.
update public.notifications set read_at = now() where user_id = 'b3000000-0000-0000-0000-000000000001' and title = 'Snow day';
update private.push_outbox set not_before = now() where category = 'university_announcements' and status = 'pending';
select private.dispatch_push();
select test_helpers.expect((select o.status = 'skipped' and o.error = 'read_in_app' from private.push_outbox o
  join public.notifications n on n.id = o.notification_id where n.title = 'Snow day'), 'Already read in the app: the held push is dropped');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($$select * from private.push_outbox$$, 'Members can''t read the delivery outbox');
select test_helpers.expect_error($$select private.dispatch_push()$$, 'Members can''t run the dispatcher');
-- The phone changes hands: Ben signs in on Stu's phone.
select public.unregister_push_token('ExponentPushToken[benphone1234]');
select test_helpers.reset_actor();
select test_helpers.expect(exists (select 1 from public.push_tokens where token = 'ExponentPushToken[benphone1234]'), 'Members can''t remove someone else''s device');
select test_helpers.notify('b3000000-0000-0000-0000-000000000001', 'event_changes', 'Event updated', 'queued before the hand-over');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000007');
select public.register_push_token('ExponentPushToken[stuphone1234]', 'ios');
select test_helpers.reset_actor();
select test_helpers.expect((select user_id = 'b3000000-0000-0000-0000-000000000007' from public.push_tokens where token = 'ExponentPushToken[stuphone1234]'), 'A phone belongs to whoever registered it last');
select test_helpers.expect((select o.status = 'skipped' and o.error = 'device_reassigned' from private.push_outbox o
  join public.notifications n on n.id = o.notification_id where n.body = 'queued before the hand-over'), 'The previous member''s queued pushes never reach the new owner');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000007');
select test_helpers.expect(public.unregister_push_token('ExponentPushToken[stuphone1234]'), 'Signing out removes the phone');
select test_helpers.reset_actor();

-- Delivery totals
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select public.admin_push_delivery_summary(7)$$, 'Students can''t see push delivery totals');
select test_helpers.denied('b3000000-0000-0000-0000-000000000002', $$select public.admin_push_delivery_summary(7)$$, 'Faculty can''t see push delivery totals by default');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000004');
select test_helpers.expect((select (s -> 'statuses' ->> 'delivered')::int = 1 and (s -> 'statuses' ->> 'failed')::int = 2
  and s -> 'errors' @> '[{"error":"InvalidCredentials","count":1}]'::jsonb and s::text not like '%ExponentPushToken%'
  from public.admin_push_delivery_summary(7) s), 'University Admins see delivery totals and error types, never tokens');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- University announcements (5100)
-- ---------------------------------------------------------------------------
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select public.send_university_announcement('Hello all', 'Hi', '{}')$$, 'Students can''t send announcements');
select test_helpers.denied('b3000000-0000-0000-0000-000000000002', $$select public.send_university_announcement('Hello all', 'Hi', '{}')$$, 'Faculty can''t send announcements without a grant');
select test_helpers.denied('b3000000-0000-0000-0000-000000000003', $$select public.send_university_announcement('Hello all', 'Hi', '{}')$$, 'Staff can''t send announcements without a grant');
select test_helpers.denied('b3000000-0000-0000-0000-000000000005', $$select public.send_university_announcement('Hello all', 'Hi', '{}')$$, 'Alumni can''t send announcements');
select test_helpers.denied(null, $$select public.send_university_announcement('Hello all', 'Hi', '{}')$$, 'Signed-out visitors can''t send announcements');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($$select public.send_university_announcement('Hi', 'Body', '{}')$$, 'Titles need 3+ characters', '%3 to 80%');
select test_helpers.expect_error($$insert into public.university_announcements (university_id, title, body) values (current_setting('test.csu')::uuid, 'Sneaky', 'x')$$,
  'Announcements can''t be inserted directly');
select set_config('test.ann1', (public.send_university_announcement('  Snow day  ', 'All classes are cancelled Tuesday.', '{student}') ->> 'id'), false);
select test_helpers.expect((select recipient_count = 2 and title = 'Snow day' and audience = '{student}' from public.university_announcements
  where id = current_setting('test.ann1')::uuid), 'An announcement to students reaches the verified students at the school');
select set_config('test.ann2', (public.send_university_announcement('Commencement', 'Join us in May.', '{}') ->> 'id'), false);
select test_helpers.reset_actor();
select test_helpers.expect((select recipient_count from public.university_announcements where id = current_setting('test.ann2')::uuid) = 5,
  'An announcement to everyone reaches everyone at the school except the sender (and nobody at other schools)');
select test_helpers.expect(not test_helpers.notified('b3000000-0000-0000-0000-000000000006', 'Commencement'), 'Other schools never get it');
select test_helpers.expect(test_helpers.audited('announcement.sent', null) or exists (select 1 from public.audit_log where action = 'announcement.sent'
  and target_id = current_setting('test.ann1')::text and actor_id = 'b3000000-0000-0000-0000-000000000004' and metadata ->> 'recipients' = '2'), 'Sending is audited with the audience and recipients');
select test_helpers.expect((select data ->> 'route' = '/announcements/' || current_setting('test.ann1') from public.notifications
  where user_id = 'b3000000-0000-0000-0000-000000000007' and category = 'university_announcements' and title = 'Snow day'), 'The notification opens the announcement');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000005');
select test_helpers.expect((select count(*) from public.university_announcements) = 1, 'Alumni only see announcements meant for them');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000006');
select test_helpers.expect((select count(*) from public.university_announcements) = 0, 'Other schools see none');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($$select public.withdraw_university_announcement(current_setting('test.ann1')::uuid, 'oops')$$, 'Faculty can''t withdraw announcements');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($$select public.withdraw_university_announcement(current_setting('test.ann1')::uuid, '')$$, 'Withdrawing needs a reason', '%reason%');
select public.withdraw_university_announcement(current_setting('test.ann1')::uuid, 'Wrong date');
select test_helpers.expect((select jsonb_array_length(public.admin_announcements(30))) = 2, 'Senders see the history, withdrawn ones included');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000007');
select test_helpers.expect((select count(*) from public.university_announcements) = 1, 'Withdrawn announcements disappear for members');
select test_helpers.expect(not exists (select 1 from public.notifications where title = 'Snow day' and category = 'university_announcements'),
  '... and so do their notifications');
select test_helpers.reset_actor();
select test_helpers.expect(exists (select 1 from public.audit_log where action = 'announcement.withdrawn' and metadata ->> 'reason' = 'Wrong date'),
  'Withdrawing is audited with the reason');
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select public.admin_announcements(30)$$, 'Students can''t see the announcement history');
-- A granted Faculty member can send; the grant is the Phase 10 permission grant.
insert into public.user_permission_grants (user_id, university_id, permission, granted_by)
values ('b3000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, 'announcements.send', 'b3000000-0000-0000-0000-000000000004');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000002');
select public.send_university_announcement('Lab safety week', 'Safety talks all week.', '{student,faculty,staff,active_member,alumni,active_alum}');
select test_helpers.expect((select audience = '{}' from public.university_announcements where title = 'Lab safety week'), 'Picking every account type means everyone');
select test_helpers.expect_error($$select public.send_university_announcement('Again ' || g, 'x', '{}') from generate_series(1, 10) g$$,
  'At most 10 announcements per school per day', '%10 announcements%');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Post notifications (5200)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('b3000000-0000-0000-0000-000000000002');
insert into public.events (id, university_id, created_by, title, category, tags, starts_at, ends_at, location_name, location_address, description, status)
values ('b3e00000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(), 'Chemistry demo night', 'academics', '{football}',
        now() + interval '3 days', now() + interval '3 days 2 hours', 'Science Hall', '1 University Way, Wilberforce, OH', 'Explosions (safe ones).', 'published');
select test_helpers.act_as('b3000000-0000-0000-0000-000000000001');
insert into public.event_registrations (event_id, user_id) values ('b3e00000-0000-0000-0000-000000000001', auth.uid());
select test_helpers.act_as('b3000000-0000-0000-0000-000000000007');
insert into public.event_registrations (event_id, user_id) values ('b3e00000-0000-0000-0000-000000000001', auth.uid());
insert into public.user_blocks (blocker_id, blocked_id, university_id) values (auth.uid(), 'b3000000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid);
select test_helpers.act_as('b3000000-0000-0000-0000-000000000002');
insert into public.posts (university_id, author_id, body) values (current_setting('test.csu')::uuid, auth.uid(), 'Bring safety goggles tomorrow!');
insert into public.posts (university_id, author_id, body) values (current_setting('test.csu')::uuid, auth.uid(), 'Second post the same day.');
select test_helpers.reset_actor();
select test_helpers.expect((select count(*) from public.notifications where user_id = 'b3000000-0000-0000-0000-000000000001' and category = 'posts' and title = 'New post from Fay Faculty') = 1,
  'People going to a host''s upcoming event hear about the host''s new post, once a day');
select test_helpers.expect(not exists (select 1 from public.notifications where user_id = 'b3000000-0000-0000-0000-000000000007' and category = 'posts'), 'Blocked members don''t');
select test_helpers.expect(not exists (select 1 from public.notifications where user_id = 'b3000000-0000-0000-0000-000000000003' and category = 'posts'), 'Members with no link to the host don''t (no following)');

-- ---------------------------------------------------------------------------
-- HYPE MAN picks (5200)
-- ---------------------------------------------------------------------------
insert into public.profile_interests (user_id, interest_key) values ('b3000000-0000-0000-0000-000000000003', 'football'), ('b3000000-0000-0000-0000-000000000001', 'football');
select test_helpers.expect(private.send_hype_man_picks(true) >= 1, 'HYPE MAN picks go out');
select test_helpers.expect((select body like 'Chemistry demo night (%) matches your interests.' and data ->> 'route' = '/events/b3e00000-0000-0000-0000-000000000001'
  from public.notifications where user_id = 'b3000000-0000-0000-0000-000000000003' and category = 'hype_man'), 'Picks name a matching event and open it');
select test_helpers.expect(not exists (select 1 from public.notifications where user_id = 'b3000000-0000-0000-0000-000000000001' and category = 'hype_man'),
  'Events you''re already going to aren''t picked');
select test_helpers.expect(private.send_hype_man_picks(true) = 0, 'At most once a week');
insert into public.notification_preferences (user_id, category, in_app_enabled) values ('b3000000-0000-0000-0000-000000000002', 'hype_man', false);

rollback;
