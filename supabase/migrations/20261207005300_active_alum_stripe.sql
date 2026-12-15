-- =============================================================================
-- 5300: Paid Active Alum with Stripe (spec §52 STRIPE PREMIUM SUBSCRIPTIONS, §53 STRIPE SECURITY,
-- Phase 11 decisions 2 and 3). Extends public.alumni_memberships (4700 / 4900); nothing new decides
-- Active Alum: the account still follows private.has_current_alumni_membership().
--
--   * A Stripe subscription is one alumni_memberships row: source 'stripe', provider_ref = the
--     subscription id (sub_...). It is written only by the stripe-webhook Edge Function through
--     public.stripe_apply_subscription (service role), after the Stripe signature was verified and
--     the subscription was read back from the Stripe API. Clients still can't write memberships.
--   * Stripe status -> membership status: active / trialing -> 'active'; past_due / unpaid / paused
--     (or an incomplete renewal) -> 'past_due' (not current, Phase 11 decision 3); canceled /
--     incomplete_expired -> 'canceled'. A first payment that never went through ('incomplete')
--     creates nothing.
--   * ends_at: when the member canceled (cancel at period end) it is the period end, so Active Alum
--     stays on until then and the hourly job ends it on time. While it renews, ends_at is the period
--     end plus a 3-day grace, so a renewal webhook that arrives late never flips the account; Stripe
--     sends the renewal (new period) or past_due long before that.
--   * private.stripe_customers maps a member to their Stripe customer (made server-side by the
--     active-alum-billing function). private.stripe_events makes every webhook idempotent: an event
--     id is applied once, in the same transaction as the membership change.
--   * private.billing_session_requests rate-limits checkout / portal links (10 per member per hour).
--   * No card data is stored anywhere in the database: Stripe Checkout and the Customer Portal
--     collect and keep it.
--   * Deleting an account while a paid membership would still renew is refused with a plain message
--     (cancel in Manage membership first), so a deleted member is never charged again.
-- =============================================================================

alter table public.alumni_memberships
  add column cancel_at_period_end boolean not null default false,
  add column current_period_end timestamptz;

comment on column public.alumni_memberships.cancel_at_period_end is
  'Stripe: the member canceled; the membership stays on until current_period_end and does not renew.';
comment on column public.alumni_memberships.current_period_end is
  'Stripe: end of the paid period (next renewal date, or the last day when canceled).';

create table private.stripe_customers (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  customer_id text not null unique check (customer_id ~ '^cus_[A-Za-z0-9]{6,64}$'),
  created_at  timestamptz not null default now()
);
comment on table private.stripe_customers is
  'Member -> Stripe customer. Written only by the active-alum-billing Edge Function (service role).';

create table private.stripe_events (
  event_id        text primary key check (event_id ~ '^evt_[A-Za-z0-9]{6,64}$'),
  event_type      text not null check (char_length(event_type) <= 100),
  subscription_id text check (char_length(subscription_id) <= 200),
  outcome         text not null default 'received' check (char_length(outcome) <= 60),
  received_at     timestamptz not null default now()
);
create index stripe_events_received_idx on private.stripe_events (received_at);
comment on table private.stripe_events is
  'Stripe webhook events already applied (idempotency). Kept 90 days; Stripe retries for 3 days.';

create table private.billing_session_requests (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('checkout', 'portal')),
  created_at timestamptz not null default now()
);
create index billing_session_requests_user_idx on private.billing_session_requests (user_id, created_at desc);

revoke all on private.stripe_customers, private.stripe_events, private.billing_session_requests
  from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Checkout / portal: who may get a link (service role, after the function verified the JWT).
-- -----------------------------------------------------------------------------
create or replace function public.billing_prepare_session(p_user_id uuid, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p        public.profiles;
  v_email    text;
  v_customer text;
begin
  if p_kind not in ('checkout', 'portal') then
    raise exception 'Unknown billing action' using errcode = '22023';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id;
  if not found then
    raise exception 'Sign in to manage Active Alum.' using errcode = '42501';
  end if;
  if v_p.account_type not in ('alumni', 'active_alum') then
    raise exception 'Active Alum is only for alumni.' using errcode = '42501';
  end if;
  if v_p.verification_status <> 'verified' then
    raise exception 'Your alumni account has to be verified by your University Admin first.'
      using errcode = '42501';
  end if;
  select c.customer_id into v_customer from private.stripe_customers c where c.user_id = p_user_id;

  if p_kind = 'checkout' then
    if private.has_current_alumni_membership(p_user_id) then
      raise exception 'You already have Active Alum.' using errcode = '23505';
    end if;
    if exists (select 1 from public.alumni_memberships m
               where m.user_id = p_user_id and m.source = 'stripe' and m.status = 'past_due') then
      raise exception 'Your last Active Alum payment didn''t go through. Update your payment method in Manage membership.'
        using errcode = '23505';
    end if;
  elsif v_customer is null then
    raise exception 'You don''t have a paid Active Alum membership to manage.' using errcode = 'P0002';
  end if;

  delete from private.billing_session_requests r
   where r.user_id = p_user_id and r.created_at < now() - interval '1 day';
  if (select count(*) from private.billing_session_requests r
      where r.user_id = p_user_id and r.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many tries. Wait a little and try again.' using errcode = '54000';
  end if;
  insert into private.billing_session_requests (user_id, kind) values (p_user_id, p_kind);

  select u.email into v_email from auth.users u where u.id = p_user_id;
  return jsonb_build_object(
    'user_id', p_user_id,
    'university_id', v_p.university_id,
    'email', v_email,
    'name', v_p.display_name,
    'customer_id', v_customer);
end;
$$;
revoke all on function public.billing_prepare_session(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_prepare_session(uuid, text) to service_role;

-- Saves the member's Stripe customer once; returns the customer that is on file.
create or replace function public.billing_save_customer(p_user_id uuid, p_customer_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer text;
begin
  insert into private.stripe_customers (user_id, customer_id) values (p_user_id, p_customer_id)
  on conflict (user_id) do nothing;
  select c.customer_id into v_customer from private.stripe_customers c where c.user_id = p_user_id;
  return v_customer;
end;
$$;
revoke all on function public.billing_save_customer(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_save_customer(uuid, text) to service_role;

-- -----------------------------------------------------------------------------
-- Webhook: apply one verified Stripe event (service role). Idempotent per event id.
-- p_status is the Stripe subscription status as read back from the Stripe API.
-- Returns what happened: applied / duplicate / ignored_* (all are a 200 for Stripe).
-- -----------------------------------------------------------------------------
create or replace function public.stripe_apply_subscription(
  p_event_id             text,
  p_event_type           text,
  p_customer_id          text,
  p_subscription_id      text,
  p_status               text,
  p_started_at           timestamptz,
  p_period_end           timestamptz,
  p_cancel_at_period_end boolean,
  p_ended_at             timestamptz,
  p_payment_failed       boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid;
  v_p        public.profiles;
  v_old      public.alumni_memberships;
  v_status   text;
  v_ends     timestamptz;
  v_outcome  text;
  v_starts   timestamptz;
begin
  -- 1. Idempotency: each event once, in this transaction.
  insert into private.stripe_events (event_id, event_type, subscription_id)
  values (p_event_id, p_event_type, p_subscription_id)
  on conflict (event_id) do nothing;
  if not found then
    return 'duplicate';
  end if;
  delete from private.stripe_events where received_at < now() - interval '90 days';

  if p_subscription_id is null or p_subscription_id !~ '^sub_[A-Za-z0-9]{6,64}$' then
    v_outcome := 'ignored_no_subscription';
  else
    select c.user_id into v_user from private.stripe_customers c where c.customer_id = p_customer_id;
    if v_user is null then
      v_outcome := 'ignored_unknown_customer';
    end if;
  end if;
  if v_outcome is not null then
    update private.stripe_events set outcome = v_outcome where event_id = p_event_id;
    return v_outcome;
  end if;

  select * into v_p from public.profiles p where p.id = v_user;
  select * into v_old from public.alumni_memberships m
   where m.source = 'stripe' and m.provider_ref = p_subscription_id for update;
  if found and v_old.user_id <> v_user then
    raise exception 'Subscription belongs to another member' using errcode = '23514';
  end if;

  v_status := case
    when p_status in ('active', 'trialing') then 'active'
    when p_status in ('past_due', 'unpaid', 'paused') then 'past_due'
    when p_status in ('canceled', 'incomplete_expired') then 'canceled'
    when p_status = 'incomplete' then case when v_old.id is null then null else 'past_due' end
    else null
  end;
  if v_status is null then
    v_outcome := case when p_status = 'incomplete' then 'ignored_incomplete' else 'ignored_status' end;
    update private.stripe_events set outcome = v_outcome where event_id = p_event_id;
    return v_outcome;
  end if;
  -- A canceled Stripe subscription never comes back (Stripe makes a new one).
  if v_old.status = 'canceled' then
    v_status := 'canceled';
  end if;

  v_starts := coalesce(v_old.starts_at, p_started_at, now());
  v_ends := case
    when v_status = 'canceled' then coalesce(p_ended_at, now())
    when coalesce(p_cancel_at_period_end, false) then p_period_end
    else p_period_end + interval '3 days'
  end;
  if v_ends is null or v_ends <= v_starts then
    v_ends := v_starts + interval '1 second';
  end if;

  if v_old.id is null then
    insert into public.alumni_memberships (user_id, university_id, source, status, starts_at, ends_at,
      provider_ref, reason, cancel_at_period_end, current_period_end, ended_at)
    values (v_user, v_p.university_id, 'stripe', v_status, v_starts, v_ends, p_subscription_id,
      'Paid with Stripe', coalesce(p_cancel_at_period_end, false), p_period_end,
      case when v_status = 'canceled' then coalesce(p_ended_at, now()) end);
  else
    update public.alumni_memberships m
       set status = v_status,
           ends_at = v_ends,
           cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
           current_period_end = coalesce(p_period_end, m.current_period_end),
           ended_at = case when v_status = 'canceled' then coalesce(m.ended_at, p_ended_at, now()) else null end,
           end_reason = case when v_status = 'canceled' then coalesce(m.end_reason, 'Stripe subscription ended') else null end
     where m.id = v_old.id;
  end if;

  if v_old.id is null or v_old.status is distinct from v_status
     or v_old.cancel_at_period_end is distinct from coalesce(p_cancel_at_period_end, false) then
    perform private.write_audit(v_p.university_id, 'alumni.membership_paid_' || v_status, 'alumni_memberships',
      v_user::text, jsonb_build_object('user_id', v_user, 'subscription', p_subscription_id,
        'stripe_status', p_status, 'cancel_at_period_end', coalesce(p_cancel_at_period_end, false),
        'period_end', p_period_end, 'event', p_event_id));
  end if;

  -- Notices the account sync doesn't send.
  if v_status = 'past_due' and v_old.status is distinct from 'past_due' then
    perform private.notify(v_user, 'account', 'Your Active Alum payment didn''t go through',
      'Update your payment method in Manage membership to keep Active Alum.',
      jsonb_build_object('route', '/alumni/active-alum'));
  elsif v_status = 'active' and coalesce(p_cancel_at_period_end, false)
        and v_old.id is not null and not v_old.cancel_at_period_end then
    perform private.notify(v_user, 'account', 'Your Active Alum membership won''t renew',
      'It stays on until the end of this billing period. You can turn renewal back on in Manage membership.',
      jsonb_build_object('route', '/alumni/active-alum'));
  end if;

  update private.stripe_events set outcome = 'applied' where event_id = p_event_id;
  return 'applied';
end;
$$;
revoke all on function public.stripe_apply_subscription(text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, boolean)
  from public, anon, authenticated;
grant execute on function public.stripe_apply_subscription(text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, boolean)
  to service_role;

-- Events with nothing to apply (e.g. an invoice without a subscription) are still recorded once.
create or replace function public.stripe_record_event(p_event_id text, p_event_type text, p_outcome text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.stripe_events (event_id, event_type, outcome)
  values (p_event_id, p_event_type, left(p_outcome, 60))
  on conflict (event_id) do nothing;
  return case when found then p_outcome else 'duplicate' end;
end;
$$;
revoke all on function public.stripe_record_event(text, text, text) from public, anon, authenticated;
grant execute on function public.stripe_record_event(text, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- Account deletion: never leave a paid membership renewing for a deleted account.
-- -----------------------------------------------------------------------------
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_university uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if exists (select 1 from public.alumni_memberships m
             where m.user_id = v_uid and m.source = 'stripe' and m.status in ('active', 'past_due')
               and not m.cancel_at_period_end) then
    raise exception 'Cancel your Active Alum membership in Manage membership first, so you aren''t charged again. Then you can delete your account.'
      using errcode = '23514';
  end if;
  select university_id into v_university from public.profiles where id = v_uid;

  perform private.write_audit(v_university, 'account.deleted', 'profiles', v_uid::text, '{}'::jsonb);
  delete from auth.users where id = v_uid;
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
