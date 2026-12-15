-- 5300: paid Active Alum with Stripe. The service-role RPCs the billing and webhook Edge Functions
-- use: who may get a checkout / portal link, the Stripe customer mapping, idempotent webhook
-- events, Stripe status -> membership status, notices, audit, account deletion guard, and that
-- complimentary grants still work. One transaction, rolled back.
begin;

create schema test_helpers;
create function test_helpers.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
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
create function test_helpers.sign_up(p_id uuid, p_email text, p_meta jsonb) returns void language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (p_id, p_email, now(), p_meta || jsonb_build_object('university_id',
    (select id::text from public.universities where slug = 'central-state')));
end $$;
create function test_helpers.denied(p_user uuid, p_sql text, p_label text) returns void language plpgsql as $$
begin
  perform test_helpers.act_as(p_user);
  perform test_helpers.expect_error(p_sql, p_label);
  perform test_helpers.reset_actor();
end $$;
create function test_helpers.acct(p_id uuid) returns text language sql security definer as $$
  select account_type::text from public.profiles where id = p_id;
$$;
create function test_helpers.notified(p_user uuid, p_like text) returns boolean language sql security definer as $$
  select exists (select 1 from public.notifications n where n.user_id = p_user and n.title like p_like);
$$;
create function test_helpers.audited(p_action text, p_user uuid) returns boolean language sql security definer as $$
  select exists (select 1 from public.audit_log a where a.action = p_action and a.target_id = p_user::text);
$$;
create function test_helpers.mem(p_sub text) returns public.alumni_memberships language sql security definer as $$
  select * from public.alumni_memberships where source = 'stripe' and provider_ref = p_sub;
$$;
-- Calls the webhook RPC as the service role.
create function test_helpers.apply(p_event text, p_sub text, p_status text, p_cancel boolean default false,
  p_period_end timestamptz default now() + interval '30 days', p_customer text default 'cus_TestAl0001')
returns text language plpgsql as $$
declare v text;
begin
  perform test_helpers.act_as_service();
  v := public.stripe_apply_subscription(p_event, 'customer.subscription.updated', p_customer, p_sub, p_status,
    now() - interval '1 minute', p_period_end, p_cancel,
    case when p_status = 'canceled' then now() end, p_status = 'past_due');
  perform test_helpers.reset_actor();
  return v;
end $$;
grant usage on schema test_helpers to anon, authenticated, service_role;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

-- b1 Al alumni (buys), b2 Stu student, b3 Pat pending alumni, b4 Ada staff + University Admin, b5 Cam alumni (complimentary)
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000001', 'al-st@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}');
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000002', 'stu-st.csu@centralstate.edu', '{"account_type":"student","display_name":"Stu Student","graduation_year":2027}');
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000003', 'pat-st@example.com', '{"account_type":"alumni","display_name":"Pat Pending","graduation_year":2012}');
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000004', 'ada-st@centralstate.edu', '{"account_type":"staff","display_name":"Ada Admin","job_title":"Dean"}');
select test_helpers.sign_up('b3000000-0000-0000-0000-000000000005', 'cam-st@example.com', '{"account_type":"alumni","display_name":"Cam Alumni","graduation_year":2010}');
update public.profiles set verification_status = 'verified', verified_at = now()
 where id::text like 'b3000000-%' and id <> 'b3000000-0000-0000-0000-000000000003';
update public.profiles set verification_status = 'pending', verified_at = null where id = 'b3000000-0000-0000-0000-000000000003';
insert into public.university_admins (university_id, user_id)
select university_id, id from public.profiles where id = 'b3000000-0000-0000-0000-000000000004';

-- Clients can't reach any of it.
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'checkout')$$, 'Members can''t call the billing check');
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select public.billing_save_customer('b3000000-0000-0000-0000-000000000001', 'cus_Fake000001')$$, 'Members can''t save a Stripe customer');
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select public.stripe_apply_subscription('evt_Fake000001', 'x', 'cus_Fake000001', 'sub_Fake000001', 'active', now(), now() + interval '30 days', false, null, false)$$, 'Members can''t apply Stripe events');
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select public.stripe_record_event('evt_Fake000001', 'x', 'y')$$, 'Members can''t record Stripe events');
select test_helpers.denied('b3000000-0000-0000-0000-000000000004', $$select * from private.stripe_customers$$, 'Admins can''t read the Stripe customer table');
select test_helpers.denied('b3000000-0000-0000-0000-000000000001', $$select * from private.stripe_events$$, 'Members can''t read Stripe events');

-- Who may check out.
select test_helpers.act_as_service();
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000002', 'checkout')$$, 'Students can''t buy Active Alum', '%only for alumni%');
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000004', 'checkout')$$, 'Staff can''t buy Active Alum', '%only for alumni%');
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000003', 'checkout')$$, 'Unverified alumni can''t buy Active Alum', '%verified%');
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'refund')$$, 'Unknown billing actions are refused');
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'portal')$$, 'No portal without a Stripe customer', '%don''t have a paid%');
select test_helpers.expect((select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'checkout') ->> 'email') = 'al-st@example.com'
  and (select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'checkout') -> 'customer_id') = 'null'::jsonb,
  'Verified alumni can check out; no customer yet');
select test_helpers.expect(public.billing_save_customer('b3000000-0000-0000-0000-000000000001', 'cus_TestAl0001') = 'cus_TestAl0001', 'The Stripe customer is saved');
select test_helpers.expect(public.billing_save_customer('b3000000-0000-0000-0000-000000000001', 'cus_TestAl0002') = 'cus_TestAl0001', 'A second customer never replaces the first');
select test_helpers.expect_error($$select public.billing_save_customer('b3000000-0000-0000-0000-000000000005', 'cus_TestAl0001')$$, 'A Stripe customer belongs to one member');
select test_helpers.expect((select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'portal') ->> 'customer_id') = 'cus_TestAl0001', 'The portal gets the saved customer');
select test_helpers.reset_actor();

-- Webhook events.
select test_helpers.expect(test_helpers.apply('evt_Unknown0001', 'sub_Unknown0001', 'active', false, now() + interval '30 days', 'cus_Nobody0001') = 'ignored_unknown_customer', 'Events for unknown customers are ignored');
select test_helpers.expect(test_helpers.apply('evt_Incomplete01', 'sub_TestAl0000', 'incomplete') = 'ignored_incomplete'
  and test_helpers.mem('sub_TestAl0000') is null, 'A first payment that didn''t go through creates no membership');
select test_helpers.expect(test_helpers.apply('evt_Created0001', 'sub_TestAl0001', 'active') = 'applied', 'A paid subscription is applied');
select test_helpers.expect(test_helpers.acct('b3000000-0000-0000-0000-000000000001') = 'active_alum', 'Paying makes the member Active Alum');
select test_helpers.expect((test_helpers.mem('sub_TestAl0001')).status = 'active'
  and (test_helpers.mem('sub_TestAl0001')).ends_at > (test_helpers.mem('sub_TestAl0001')).current_period_end
  and (test_helpers.mem('sub_TestAl0001')).ends_at <= (test_helpers.mem('sub_TestAl0001')).current_period_end + interval '3 days',
  'A renewing membership ends 3 days after the period end (grace for the renewal webhook)');
select test_helpers.expect(test_helpers.audited('alumni.membership_paid_active', 'b3000000-0000-0000-0000-000000000001')
  and test_helpers.notified('b3000000-0000-0000-0000-000000000001', 'You''re now an Active Alum'), 'Paid start is audited and the member is told');
select test_helpers.expect(test_helpers.apply('evt_Created0001', 'sub_TestAl0001', 'canceled') = 'duplicate'
  and (test_helpers.mem('sub_TestAl0001')).status = 'active', 'A repeated event id is not applied again (idempotent)');
select test_helpers.expect((select count(*) from private.stripe_events where event_id = 'evt_Created0001') = 1, 'Each event is stored once');

select test_helpers.act_as_service();
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'checkout')$$, 'Active Alum can''t buy a second membership', '%already%');
select test_helpers.reset_actor();

select test_helpers.act_as('b3000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) from public.alumni_memberships) = 1 and (select source from public.alumni_memberships) = 'stripe', 'Members read their own paid membership');
select test_helpers.expect_error($$update public.alumni_memberships set cancel_at_period_end = false$$, 'Members can''t change their paid membership');
select test_helpers.reset_actor();

select test_helpers.act_as('b3000000-0000-0000-0000-000000000004');
select test_helpers.expect_error($$select public.admin_set_active_alum('b3000000-0000-0000-0000-000000000001', false, null, 'Stop')$$, 'Admins still can''t end a paid membership', '%paid%');
select test_helpers.reset_actor();

-- Account deletion while it would renew.
select test_helpers.act_as('b3000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($$select public.delete_my_account()$$, 'An account with a renewing paid membership can''t be deleted yet', '%Cancel your Active Alum%');
select test_helpers.reset_actor();

-- Cancel at period end.
select test_helpers.expect(test_helpers.apply('evt_CancelEnd01', 'sub_TestAl0001', 'active', true, now() + interval '30 days') = 'applied', 'Cancel at period end is applied');
select test_helpers.expect((test_helpers.mem('sub_TestAl0001')).cancel_at_period_end
  and (test_helpers.mem('sub_TestAl0001')).ends_at = (test_helpers.mem('sub_TestAl0001')).current_period_end
  and test_helpers.acct('b3000000-0000-0000-0000-000000000001') = 'active_alum', 'A canceled membership stays on until the period end');
select test_helpers.expect(test_helpers.notified('b3000000-0000-0000-0000-000000000001', 'Your Active Alum membership won''t renew'), 'The member is told it won''t renew');
select test_helpers.expect(test_helpers.apply('evt_Resume00001', 'sub_TestAl0001', 'active', false) = 'applied'
  and not (test_helpers.mem('sub_TestAl0001')).cancel_at_period_end, 'Renewal can be turned back on');

-- Payment failure.
select test_helpers.expect(test_helpers.apply('evt_PastDue0001', 'sub_TestAl0001', 'past_due') = 'applied', 'A failed payment is applied');
select test_helpers.expect((test_helpers.mem('sub_TestAl0001')).status = 'past_due'
  and test_helpers.acct('b3000000-0000-0000-0000-000000000001') = 'alumni', 'Past due does not keep Active Alum');
select test_helpers.expect(test_helpers.notified('b3000000-0000-0000-0000-000000000001', 'Your Active Alum payment didn''t go through')
  and test_helpers.audited('alumni.membership_paid_past_due', 'b3000000-0000-0000-0000-000000000001'), 'Payment failure is told and audited');
select test_helpers.act_as_service();
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'checkout')$$, 'Past due members fix payment instead of buying again', '%payment method%');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.apply('evt_Recover0001', 'sub_TestAl0001', 'active') = 'applied'
  and test_helpers.acct('b3000000-0000-0000-0000-000000000001') = 'active_alum', 'A recovered payment brings Active Alum back');

-- Expiry job and late webhooks.
update public.alumni_memberships set starts_at = now() - interval '40 days', ends_at = now() - interval '1 minute', current_period_end = now() - interval '3 days'
 where provider_ref = 'sub_TestAl0001';
select private.expire_alumni_memberships();
select test_helpers.expect((test_helpers.mem('sub_TestAl0001')).status = 'expired' and test_helpers.acct('b3000000-0000-0000-0000-000000000001') = 'alumni', 'The hourly job ends a membership past its end');
select test_helpers.expect(test_helpers.apply('evt_Renewed0001', 'sub_TestAl0001', 'active') = 'applied'
  and (test_helpers.mem('sub_TestAl0001')).status = 'active' and test_helpers.acct('b3000000-0000-0000-0000-000000000001') = 'active_alum', 'A late renewal brings an expired membership back');

-- Subscription deleted.
select test_helpers.expect(test_helpers.apply('evt_Deleted0001', 'sub_TestAl0001', 'canceled') = 'applied', 'A deleted subscription is applied');
select test_helpers.expect((test_helpers.mem('sub_TestAl0001')).status = 'canceled' and (test_helpers.mem('sub_TestAl0001')).ended_at is not null
  and test_helpers.acct('b3000000-0000-0000-0000-000000000001') = 'alumni', 'Canceled ends Active Alum');
select test_helpers.expect(test_helpers.apply('evt_Stale000001', 'sub_TestAl0001', 'active') = 'applied'
  and (test_helpers.mem('sub_TestAl0001')).status = 'canceled', 'A canceled subscription never comes back');
select test_helpers.expect_error($$select test_helpers.apply('evt_Other000001', 'sub_TestAl0001', 'active', false, now() + interval '30 days', 'cus_TestCam001')$$, 'A subscription can''t move to another member')
  from (select 1) x where (select public.billing_save_customer('b3000000-0000-0000-0000-000000000005', 'cus_TestCam001')) is not null;
select test_helpers.reset_actor();

select test_helpers.act_as_service();
select test_helpers.expect(public.stripe_record_event('evt_Invoice0001', 'invoice.payment_failed', 'ignored_no_subscription') = 'ignored_no_subscription'
  and public.stripe_record_event('evt_Invoice0001', 'invoice.payment_failed', 'ignored_no_subscription') = 'duplicate', 'Events with nothing to apply are recorded once');
select test_helpers.reset_actor();

-- Complimentary grants still work next to paid memberships.
select test_helpers.act_as('b3000000-0000-0000-0000-000000000004');
select public.admin_set_active_alum('b3000000-0000-0000-0000-000000000005', true, null, 'Alumni board');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.acct('b3000000-0000-0000-0000-000000000005') = 'active_alum', 'Complimentary grants still work');
select test_helpers.act_as_service();
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000005', 'checkout')$$, 'A complimentary Active Alum isn''t sold a paid one', '%already%');
select test_helpers.reset_actor();

-- Rate limit: 10 links per member per hour.
select test_helpers.act_as_service();
select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'portal') from generate_series(1, 7);
select test_helpers.expect_error($$select public.billing_prepare_session('b3000000-0000-0000-0000-000000000001', 'portal')$$, 'Billing links are rate limited', '%Too many%');
select test_helpers.reset_actor();

-- Deletion is allowed once nothing renews.
select test_helpers.act_as('b3000000-0000-0000-0000-000000000001');
select public.delete_my_account();
select test_helpers.reset_actor();
select test_helpers.expect(not exists (select 1 from public.profiles where id = 'b3000000-0000-0000-0000-000000000001')
  and not exists (select 1 from private.stripe_customers where customer_id = 'cus_TestAl0001'), 'Account deletion works after the membership ended and removes the mapping');

rollback;
