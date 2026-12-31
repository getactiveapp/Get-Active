-- 5400: paid Active Member for approved students. Approval gate for checkout, RBAC (approval AND
-- active subscription) in my_permissions / RLS, idempotent plan-aware webhook, statuses, notices,
-- audit, expiry, duplicates, rate limit, deletion guard, RLS on the membership table, and that the
-- Active Alum plan still works through the old and new signatures. One transaction, rolled back.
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


create function test_helpers.mapply(p_event text, p_sub text, p_status text, p_customer text,
  p_cancel boolean default false, p_period_end timestamptz default now() + interval '30 days', p_plan text default 'active_member')
returns text language plpgsql as $$
declare v text;
begin
  perform test_helpers.act_as_service();
  v := public.stripe_apply_subscription(p_event, 'customer.subscription.updated', p_customer, p_sub, p_status,
    now() - interval '1 minute', p_period_end, p_cancel,
    case when p_status = 'canceled' then now() end, p_status = 'past_due', p_plan);
  perform test_helpers.reset_actor();
  return v;
end $$;
create function test_helpers.can_post(p_user uuid) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform test_helpers.act_as(p_user);
  select 'posts.create' in (select permission from public.my_permissions()) into v;
  perform test_helpers.reset_actor();
  return v;
end $$;
create function test_helpers.mmem(p_sub text) returns public.active_member_memberships language sql security definer as $$
  select * from public.active_member_memberships where source = 'stripe' and provider_ref = p_sub;
$$;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

-- c1 Stu student (applies, approved), c2 Una unapproved student, c3 Ada admin, c4 Al alumni, c5 Pen unverified student
select test_helpers.sign_up('c4000000-0000-0000-0000-000000000001', 'stu-am.csu@centralstate.edu', '{"account_type":"student","display_name":"Stu Student","graduation_year":2027}');
select test_helpers.sign_up('c4000000-0000-0000-0000-000000000002', 'una-am.csu@centralstate.edu', '{"account_type":"student","display_name":"Una Student","graduation_year":2027}');
select test_helpers.sign_up('c4000000-0000-0000-0000-000000000003', 'ada-am@centralstate.edu', '{"account_type":"staff","display_name":"Ada Admin","job_title":"Dean"}');
select test_helpers.sign_up('c4000000-0000-0000-0000-000000000004', 'al-am@example.com', '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}');
select test_helpers.sign_up('c4000000-0000-0000-0000-000000000005', 'pen-am.csu@centralstate.edu', '{"account_type":"student","display_name":"Pen Pending","graduation_year":2028}');
update public.profiles set verification_status = 'verified', verified_at = now()
 where id::text like 'c4000000-%' and id <> 'c4000000-0000-0000-0000-000000000005';
update public.profiles set verification_status = 'pending', verified_at = null where id = 'c4000000-0000-0000-0000-000000000005';
insert into public.university_admins (university_id, user_id)
select university_id, id from public.profiles where id = 'c4000000-0000-0000-0000-000000000003';

-- Clients can't reach the service RPCs or write memberships.
select test_helpers.denied('c4000000-0000-0000-0000-000000000001', $$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member')$$, 'Members can''t call the plan billing check');
select test_helpers.denied('c4000000-0000-0000-0000-000000000001', $$select public.stripe_apply_subscription('evt_Fake000001', 'x', 'cus_Fake000001', 'sub_Fake000001', 'active', now(), now() + interval '30 days', false, null, false, 'active_member')$$, 'Members can''t apply plan Stripe events');
select test_helpers.denied('c4000000-0000-0000-0000-000000000001', $$insert into public.active_member_memberships (user_id, university_id, provider_ref) select id, university_id, 'sub_SelfGrant01' from public.profiles where id = 'c4000000-0000-0000-0000-000000000001'$$, 'Members can''t give themselves a membership');

-- Before approval.
select test_helpers.act_as_service();
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member')$$, 'A student can''t check out before approval', '%approved first%');
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000004', 'checkout', 'active_member')$$, 'Alumni can''t buy Active Member', '%only for students%');
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000003', 'checkout', 'active_member')$$, 'Staff can''t buy Active Member', '%only for students%');
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000005', 'checkout', 'active_member')$$, 'Unverified students can''t buy Active Member', '%verified%');
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'premium')$$, 'Unknown plans are refused', '%Unknown billing plan%');
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_alum')$$, 'The plan overload still refuses students for Active Alum', '%only for alumni%');
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'portal', 'active_member')$$, 'No portal without a paid Active Member subscription', '%don''t have a paid%');
select test_helpers.reset_actor();
select test_helpers.denied(null, $$select public.my_active_member_status()$$, 'Signed-out visitors can''t read Active Member status');

-- Phase 6 approval.
select test_helpers.act_as('c4000000-0000-0000-0000-000000000001');
insert into public.active_member_applications (applicant_id, university_id, organization_name, organization_category, applicant_role_title, description)
select auth.uid(), university_id, 'Step Team', 'Dance', 'President', 'We perform at games and host step shows on campus.' from public.profiles where id = auth.uid();
select test_helpers.reset_actor();
select test_helpers.act_as('c4000000-0000-0000-0000-000000000003');
select public.review_active_member_application((select id from public.active_member_applications where applicant_id = 'c4000000-0000-0000-0000-000000000001'), true, 'Welcome');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.acct('c4000000-0000-0000-0000-000000000001') = 'active_member', 'Approval still makes the student an Active Member account');
select test_helpers.expect(exists (select 1 from public.notifications where user_id = 'c4000000-0000-0000-0000-000000000001' and body like '%Subscribe to Active Member%'), 'The approval notice says to subscribe');
select test_helpers.expect(not test_helpers.can_post('c4000000-0000-0000-0000-000000000001'), 'Approved but unpaid: no creator permissions');
select test_helpers.act_as('c4000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($$insert into public.posts (university_id, author_id, body) values (private.current_university_id(), auth.uid(), 'Hello campus')$$, 'Approved but unpaid: posting is blocked by RLS');
select test_helpers.expect((public.my_active_member_status() ->> 'approved')::boolean and not (public.my_active_member_status() ->> 'active')::boolean, 'Status: approved, not active (subscribe to activate)');
select test_helpers.reset_actor();

select test_helpers.act_as_service();
select test_helpers.expect((select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member') ->> 'plan') = 'active_member'
  and (select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member') ->> 'email') = 'stu-am.csu@centralstate.edu', 'Approved students can check out');
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000002', 'checkout', 'active_member')$$, 'Unapproved students still can''t check out', '%approved first%');
select public.billing_save_customer('c4000000-0000-0000-0000-000000000001', 'cus_TestStu0001');
select public.billing_save_customer('c4000000-0000-0000-0000-000000000002', 'cus_TestUna0001');
select public.billing_save_customer('c4000000-0000-0000-0000-000000000004', 'cus_TestAlam001');
select test_helpers.reset_actor();

-- Webhook.
select test_helpers.expect(test_helpers.mapply('evt_AmUnknown01', 'sub_AmUnknown01', 'active', 'cus_Nobody0001') = 'ignored_unknown_customer', 'Unknown customers are ignored');
select test_helpers.expect(test_helpers.mapply('evt_AmUnapprov1', 'sub_AmUna00001', 'active', 'cus_TestUna0001') = 'ignored_not_approved'
  and test_helpers.mmem('sub_AmUna00001') is null, 'A subscription for an unapproved student creates no membership');
select test_helpers.expect(test_helpers.mapply('evt_AmIncompl01', 'sub_AmStu00000', 'incomplete', 'cus_TestStu0001') = 'ignored_incomplete'
  and test_helpers.mmem('sub_AmStu00000') is null, 'A first payment that didn''t go through creates no membership');
select test_helpers.expect(test_helpers.mapply('evt_AmCreated01', 'sub_AmStu00001', 'active', 'cus_TestStu0001') = 'applied', 'A paid Active Member subscription is applied');
select test_helpers.expect(test_helpers.can_post('c4000000-0000-0000-0000-000000000001'), 'Approved and paid: creator permissions are on');
select test_helpers.expect((test_helpers.mmem('sub_AmStu00001')).ends_at = (test_helpers.mmem('sub_AmStu00001')).current_period_end + interval '3 days', 'Renewing membership: period end + 3-day grace');
select test_helpers.expect(test_helpers.audited('active_member.subscription_paid_active', 'c4000000-0000-0000-0000-000000000001')
  and test_helpers.notified('c4000000-0000-0000-0000-000000000001', 'Your Active Member subscription is on'), 'Paid start is audited and the member is told');
select test_helpers.expect(test_helpers.mapply('evt_AmCreated01', 'sub_AmStu00001', 'canceled', 'cus_TestStu0001') = 'duplicate'
  and (test_helpers.mmem('sub_AmStu00001')).status = 'active', 'A repeated event id is not applied again (idempotent)');
select test_helpers.expect(test_helpers.mapply('evt_AmSecond001', 'sub_AmStu00002', 'active', 'cus_TestStu0001') = 'ignored_duplicate_membership'
  and (select count(*) from public.active_member_memberships where user_id = 'c4000000-0000-0000-0000-000000000001') = 1, 'No second live membership for one member');

select test_helpers.act_as_service();
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member')$$, 'An active member can''t buy a second subscription', '%already%');
select test_helpers.expect((select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'portal', 'active_member') ->> 'customer_id') = 'cus_TestStu0001', 'Manage subscription gets the saved customer');
select test_helpers.reset_actor();
select test_helpers.act_as('c4000000-0000-0000-0000-000000000001');
insert into public.posts (university_id, author_id, body) values (private.current_university_id(), auth.uid(), 'Step show Friday');
select test_helpers.expect((select count(*) from public.active_member_memberships) = 1, 'Members read their own membership');
select test_helpers.expect((public.my_active_member_status() ->> 'active')::boolean, 'Status: active');
select test_helpers.reset_actor();
select test_helpers.act_as('c4000000-0000-0000-0000-000000000002');
select test_helpers.expect((select count(*) from public.active_member_memberships) = 0, 'Members don''t see others'' memberships');
select test_helpers.reset_actor();
select test_helpers.denied('c4000000-0000-0000-0000-000000000001', $$update public.active_member_memberships set status = 'active', ends_at = null$$, 'Members can''t change their membership');

select test_helpers.act_as('c4000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($$select public.delete_my_account()$$, 'Organization owners must transfer or remove their organization first', '%You own an active organization%');
select test_helpers.reset_actor();
select set_config('test.owned_orgs', (select coalesce(jsonb_agg(id), '[]'::jsonb)::text from public.organizations where owner_id = 'c4000000-0000-0000-0000-000000000001' and status = 'active'), false);
update public.organizations set owner_id = 'c4000000-0000-0000-0000-000000000002'
 where id in (select value::uuid from jsonb_array_elements_text(current_setting('test.owned_orgs')::jsonb));
select test_helpers.act_as('c4000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($$select public.delete_my_account()$$, 'Deletion is blocked while the subscription would renew', '%Cancel your Active Member subscription%');
select test_helpers.reset_actor();
update public.organizations set owner_id = 'c4000000-0000-0000-0000-000000000001'
 where id in (select value::uuid from jsonb_array_elements_text(current_setting('test.owned_orgs')::jsonb));
select test_helpers.act_as('c4000000-0000-0000-0000-000000000001');
select test_helpers.reset_actor();

-- Cancel at period end.
select test_helpers.expect(test_helpers.mapply('evt_AmCancelE01', 'sub_AmStu00001', 'active', 'cus_TestStu0001', true) = 'applied', 'Cancel at period end is applied');
select test_helpers.expect((test_helpers.mmem('sub_AmStu00001')).cancel_at_period_end
  and (test_helpers.mmem('sub_AmStu00001')).ends_at = (test_helpers.mmem('sub_AmStu00001')).current_period_end
  and test_helpers.can_post('c4000000-0000-0000-0000-000000000001'), 'Canceled at period end: creator tools stay on until the period end');
select test_helpers.expect(test_helpers.notified('c4000000-0000-0000-0000-000000000001', 'Your Active Member subscription won''t renew'), 'The member is told it won''t renew');
select test_helpers.expect(test_helpers.mapply('evt_AmResume001', 'sub_AmStu00001', 'active', 'cus_TestStu0001', false) = 'applied'
  and not (test_helpers.mmem('sub_AmStu00001')).cancel_at_period_end, 'Renewal can be turned back on');

-- Payment failure pauses the creator tools.
select test_helpers.expect(test_helpers.mapply('evt_AmPastDue01', 'sub_AmStu00001', 'past_due', 'cus_TestStu0001') = 'applied', 'A failed payment is applied');
select test_helpers.expect((test_helpers.mmem('sub_AmStu00001')).status = 'past_due'
  and not test_helpers.can_post('c4000000-0000-0000-0000-000000000001')
  and test_helpers.acct('c4000000-0000-0000-0000-000000000001') = 'active_member', 'Past due pauses creator tools; the approval stays');
select test_helpers.expect(test_helpers.notified('c4000000-0000-0000-0000-000000000001', 'Your Active Member payment didn''t go through')
  and test_helpers.audited('active_member.subscription_paid_past_due', 'c4000000-0000-0000-0000-000000000001'), 'Payment failure is told and audited');
select test_helpers.act_as_service();
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member')$$, 'Past due members fix payment instead of buying again', '%payment method%');
select test_helpers.expect((select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'portal', 'active_member') ->> 'customer_id') = 'cus_TestStu0001', 'Past due members can open Manage subscription');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.mapply('evt_AmRecover01', 'sub_AmStu00001', 'active', 'cus_TestStu0001') = 'applied'
  and test_helpers.can_post('c4000000-0000-0000-0000-000000000001'), 'A recovered payment turns the creator tools back on');

-- Expiry job and late renewal.
update public.active_member_memberships set starts_at = now() - interval '40 days', ends_at = now() - interval '1 minute', current_period_end = now() - interval '3 days'
 where provider_ref = 'sub_AmStu00001';
select test_helpers.expect(not test_helpers.can_post('c4000000-0000-0000-0000-000000000001'), 'Creator tools stop at the end time, before the hourly job runs');
select private.expire_active_member_memberships();
select test_helpers.expect((test_helpers.mmem('sub_AmStu00001')).status = 'expired', 'The hourly job marks a membership past its end as expired');
select test_helpers.expect(test_helpers.notified('c4000000-0000-0000-0000-000000000001', 'Your Active Member subscription ended'), 'The member is told the subscription ended');
select test_helpers.expect(test_helpers.mapply('evt_AmRenewed01', 'sub_AmStu00001', 'active', 'cus_TestStu0001') = 'applied'
  and (test_helpers.mmem('sub_AmStu00001')).status = 'active' and test_helpers.can_post('c4000000-0000-0000-0000-000000000001'), 'A late renewal brings an expired membership back');

-- Subscription deleted.
select test_helpers.expect(test_helpers.mapply('evt_AmDeleted01', 'sub_AmStu00001', 'canceled', 'cus_TestStu0001') = 'applied', 'A deleted subscription is applied');
select test_helpers.expect((test_helpers.mmem('sub_AmStu00001')).status = 'canceled' and (test_helpers.mmem('sub_AmStu00001')).ended_at is not null
  and not test_helpers.can_post('c4000000-0000-0000-0000-000000000001')
  and test_helpers.acct('c4000000-0000-0000-0000-000000000001') = 'active_member', 'Canceled ends the creator tools; the approval stays');
select test_helpers.expect(test_helpers.mapply('evt_AmStale0001', 'sub_AmStu00001', 'active', 'cus_TestStu0001') = 'applied'
  and (test_helpers.mmem('sub_AmStu00001')).status = 'canceled', 'A canceled subscription never comes back');
select test_helpers.act_as_service();
select test_helpers.expect((select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member') ->> 'plan') = 'active_member', 'Approved members whose subscription ended can subscribe again');
select test_helpers.expect_error($$select test_helpers.mapply('evt_AmOther0001', 'sub_AmStu00001', 'canceled', 'cus_TestUna0001')$$, 'A subscription can''t move to another member', '%another member%');
select test_helpers.reset_actor();

-- Active Alum still works through the old signature and the plan overload.
select test_helpers.act_as_service();
select test_helpers.expect((select public.billing_prepare_session('c4000000-0000-0000-0000-000000000004', 'checkout') ->> 'email') = 'al-am@example.com'
  and (select public.billing_prepare_session('c4000000-0000-0000-0000-000000000004', 'checkout', 'active_alum') ->> 'email') = 'al-am@example.com', 'Active Alum checkout check works with and without the plan');
select test_helpers.reset_actor();
select test_helpers.expect(test_helpers.mapply('evt_AmAlum00001', 'sub_AmAlum0001', 'active', 'cus_TestAlam001', false, now() + interval '30 days', 'active_alum') = 'applied'
  and test_helpers.acct('c4000000-0000-0000-0000-000000000004') = 'active_alum', 'The plan overload applies Active Alum subscriptions as before');
select test_helpers.expect(not exists (select 1 from public.active_member_memberships where provider_ref = 'sub_AmAlum0001'), 'An Active Alum subscription never creates an Active Member membership');

-- Rate limit: 10 links per member per hour.
select test_helpers.act_as_service();
select test_helpers.reset_actor();
delete from private.billing_session_requests where user_id = 'c4000000-0000-0000-0000-000000000001';
select test_helpers.act_as_service();
select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member') from generate_series(1, 10);
select test_helpers.expect_error($$select public.billing_prepare_session('c4000000-0000-0000-0000-000000000001', 'checkout', 'active_member')$$, 'Billing links are rate limited', '%Too many%');
select test_helpers.reset_actor();

-- Deletion after the subscription ended.
update public.organizations set owner_id = 'c4000000-0000-0000-0000-000000000002'
 where owner_id = 'c4000000-0000-0000-0000-000000000001' and status = 'active';
select test_helpers.act_as('c4000000-0000-0000-0000-000000000001');
select public.delete_my_account();
select test_helpers.reset_actor();
select test_helpers.expect(not exists (select 1 from public.profiles where id = 'c4000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.active_member_memberships where provider_ref = 'sub_AmStu00001'), 'Account deletion works after the subscription ended');

rollback;
