-- =============================================================================
-- 7800: Google Play Billing for Android subscriptions (Active Member $4.99/mo
-- and Active Alum $7.99/mo). iOS stays on Stripe external checkout unchanged.
--
--   * Reuses public.alumni_memberships and public.active_member_memberships
--     with source = 'google_play' and provider_ref = 'gp_' || sha256(token).
--     Raw Google Play purchase tokens are NEVER exposed in public.* tables;
--     they live only in private.google_play_purchases (RLS enabled, no grants
--     to anon/authenticated).
--   * private.google_play_account_links maps user_id <-> obfuscatedExternalAccountId
--     (SHA-256 hex of 'ga-play:' || user_id) for O(1) RTDN attribution even if
--     an RTDN arrives before client verify finishes.
--   * private.google_play_events provides idempotency per Pub/Sub messageId or
--     verify event id. last_event_time_ms provides order safety so older events
--     can never overwrite newer subscription states.
--   * Cross-provider duplicate protection: one user can never hold the same plan
--     through both Stripe and Google Play. Enforced in both play_prepare_purchase,
--     play_apply_subscription, and billing_prepare_session.
--   * All Play RPCs are service_role-only (revoked from public, anon, authenticated).
--   * delete_my_account() also blocks deleting an account with an auto-renewing
--     Google Play subscription so a deleted user is not silently charged again.
-- =============================================================================

-- Allow Play billing rate-limit entries alongside Stripe checkout/portal entries.
alter table private.billing_session_requests
  drop constraint if exists billing_session_requests_kind_check;
alter table private.billing_session_requests
  add constraint billing_session_requests_kind_check
  check (kind in ('checkout', 'portal', 'play_prepare', 'play_verify', 'play_restore'));

-- -----------------------------------------------------------------------------
-- Private tables (not exposed via PostgREST; RLS enabled as defense-in-depth).
-- -----------------------------------------------------------------------------
create table if not exists private.google_play_account_links (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  account_hash text not null unique check (account_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now()
);
comment on table private.google_play_account_links is
  'Maps user_id to the SHA-256 obfuscatedExternalAccountId sent to Google Play Billing.';
alter table private.google_play_account_links enable row level security;
revoke all on private.google_play_account_links from public, anon, authenticated;

create table if not exists private.google_play_purchases (
  token_hash                text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  purchase_token            text not null unique check (char_length(purchase_token) between 10 and 2048),
  user_id                   uuid not null references public.profiles (id) on delete cascade,
  plan                      text not null check (plan in ('active_alum', 'active_member')),
  package_name              text not null check (char_length(package_name) between 3 and 120),
  product_id                text not null check (char_length(product_id) between 1 and 100),
  base_plan_id              text check (base_plan_id is null or char_length(base_plan_id) <= 100),
  latest_order_id           text check (latest_order_id is null or char_length(latest_order_id) <= 120),
  linked_purchase_token_hash text references private.google_play_purchases (token_hash) on delete set null,
  subscription_state        text not null check (char_length(subscription_state) <= 60),
  acknowledged              boolean not null default false,
  last_event_time_ms        bigint not null default 0 check (last_event_time_ms >= 0),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
comment on table private.google_play_purchases is
  'Verified Google Play subscription purchase tokens. Service-role only; raw tokens never exposed to clients.';

create index if not exists google_play_purchases_user_plan_idx
  on private.google_play_purchases (user_id, plan);
create index if not exists google_play_purchases_linked_idx
  on private.google_play_purchases (linked_purchase_token_hash)
  where linked_purchase_token_hash is not null;

drop trigger if exists google_play_purchases_set_updated_at on private.google_play_purchases;
create trigger google_play_purchases_set_updated_at
  before update on private.google_play_purchases
  for each row execute function private.set_updated_at();

alter table private.google_play_purchases enable row level security;
revoke all on private.google_play_purchases from public, anon, authenticated;

create table if not exists private.google_play_events (
  event_id          text primary key check (char_length(event_id) between 1 and 200),
  notification_type integer,
  token_hash        text check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  event_time_ms     bigint check (event_time_ms is null or event_time_ms >= 0),
  outcome           text not null default 'received' check (char_length(outcome) <= 80),
  received_at       timestamptz not null default now()
);
comment on table private.google_play_events is
  'Google Play RTDN and verification events already applied (idempotency). Kept 90 days.';

create index if not exists google_play_events_received_idx
  on private.google_play_events (received_at);
create index if not exists google_play_events_token_idx
  on private.google_play_events (token_hash)
  where token_hash is not null;

alter table private.google_play_events enable row level security;
revoke all on private.google_play_events from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Update Stripe billing_prepare_session overloads so a user with an active or
-- past-due Google Play subscription cannot start a duplicate Stripe checkout.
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
    if exists (select 1 from public.alumni_memberships m
               where m.user_id = p_user_id and m.source = 'google_play'
                 and m.status in ('active', 'past_due')) then
      raise exception 'You already have an Active Alum membership through Google Play. Manage it in Google Play instead of subscribing again.'
        using errcode = '23505';
    end if;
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

create or replace function public.billing_prepare_session(p_user_id uuid, p_kind text, p_plan text)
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
  if p_plan is null or p_plan not in ('active_alum', 'active_member') then
    raise exception 'Unknown billing plan' using errcode = '22023';
  end if;
  if p_plan = 'active_alum' then
    return public.billing_prepare_session(p_user_id, p_kind);
  end if;

  if p_kind not in ('checkout', 'portal') then
    raise exception 'Unknown billing action' using errcode = '22023';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id;
  if not found then
    raise exception 'Sign in to manage your Active Member subscription.' using errcode = '42501';
  end if;
  if v_p.account_type not in ('student', 'active_member') then
    raise exception 'Active Member subscriptions are only for students.' using errcode = '42501';
  end if;
  if v_p.verification_status <> 'verified' then
    raise exception 'Your student account has to be verified first.' using errcode = '42501';
  end if;
  select c.customer_id into v_customer from private.stripe_customers c where c.user_id = p_user_id;

  if p_kind = 'checkout' then
    if not private.is_approved_active_member(p_user_id) then
      raise exception 'Your Active Member application has to be approved first.' using errcode = '42501';
    end if;
    if exists (select 1 from public.active_member_memberships m
               where m.user_id = p_user_id and m.source = 'google_play'
                 and m.status in ('active', 'past_due')) then
      raise exception 'You already have an Active Member subscription through Google Play. Manage it in Google Play instead of subscribing again.'
        using errcode = '23505';
    end if;
    if private.has_current_active_member_membership(p_user_id) then
      raise exception 'You already have an active Active Member subscription.' using errcode = '23505';
    end if;
    if exists (select 1 from public.active_member_memberships m
               where m.user_id = p_user_id and m.source = 'stripe' and m.status = 'past_due') then
      raise exception 'Your last Active Member payment didn''t go through. Update your payment method in Manage subscription.'
        using errcode = '23505';
    end if;
  elsif v_customer is null then
    raise exception 'You don''t have a paid Active Member subscription to manage.' using errcode = 'P0002';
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
revoke all on function public.billing_prepare_session(uuid, text, text) from public, anon, authenticated;
grant execute on function public.billing_prepare_session(uuid, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- Play Billing RPC 1: Prepare purchase (eligibility, cross-provider duplicate
-- guard, rate limit, and account hash registration). Service-role only.
-- -----------------------------------------------------------------------------
create or replace function public.play_prepare_purchase(
  p_user_id      uuid,
  p_plan         text,
  p_account_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.profiles;
begin
  if p_plan is null or p_plan not in ('active_alum', 'active_member') then
    raise exception 'Unknown billing plan.' using errcode = '22023';
  end if;
  if p_account_hash is null or p_account_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid account hash.' using errcode = '22023';
  end if;

  select * into v_p from public.profiles p where p.id = p_user_id;
  if not found then
    raise exception 'Sign in to subscribe.' using errcode = '42501';
  end if;

  if p_plan = 'active_alum' then
    if v_p.account_type not in ('alumni', 'active_alum') then
      raise exception 'Active Alum is only for alumni.' using errcode = '42501';
    end if;
    if v_p.verification_status <> 'verified' then
      raise exception 'Your alumni account has to be verified by your University Admin first.'
        using errcode = '42501';
    end if;
    if exists (select 1 from public.alumni_memberships m
               where m.user_id = p_user_id and m.source = 'stripe'
                 and m.status in ('active', 'past_due')) then
      raise exception 'You already have an Active Alum membership on another device. Manage that subscription instead of subscribing again.'
        using errcode = '23505';
    end if;
    if exists (select 1 from public.alumni_memberships m
               where m.user_id = p_user_id and m.source = 'complimentary'
                 and m.status = 'active' and (m.ends_at is null or m.ends_at > now())) then
      raise exception 'You already have a complimentary Active Alum membership.'
        using errcode = '23505';
    end if;
    if private.has_current_alumni_membership(p_user_id) then
      raise exception 'You already have an active Active Alum membership.'
        using errcode = '23505';
    end if;
    if exists (select 1 from public.alumni_memberships m
               where m.user_id = p_user_id and m.source = 'google_play' and m.status = 'past_due') then
      raise exception 'Your Google Play payment for Active Alum didn''t go through. Update your payment method in Google Play.'
        using errcode = '23505';
    end if;
  else
    if v_p.account_type not in ('student', 'active_member') then
      raise exception 'Active Member subscriptions are only for students.' using errcode = '42501';
    end if;
    if v_p.verification_status <> 'verified' then
      raise exception 'Your student account has to be verified first.' using errcode = '42501';
    end if;
    if not private.is_approved_active_member(p_user_id) then
      raise exception 'Your Active Member application has to be approved first.' using errcode = '42501';
    end if;
    if exists (select 1 from public.active_member_memberships m
               where m.user_id = p_user_id and m.source = 'stripe'
                 and m.status in ('active', 'past_due')) then
      raise exception 'You already have an Active Member subscription on another device. Manage that subscription instead of subscribing again.'
        using errcode = '23505';
    end if;
    if private.has_current_active_member_membership(p_user_id) then
      raise exception 'You already have an active Active Member subscription.'
        using errcode = '23505';
    end if;
    if exists (select 1 from public.active_member_memberships m
               where m.user_id = p_user_id and m.source = 'google_play' and m.status = 'past_due') then
      raise exception 'Your Google Play payment for Active Member didn''t go through. Update your payment method in Google Play.'
        using errcode = '23505';
    end if;
  end if;

  delete from private.billing_session_requests r
   where r.user_id = p_user_id and r.created_at < now() - interval '1 day';
  if (select count(*) from private.billing_session_requests r
      where r.user_id = p_user_id and r.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many tries. Wait a little and try again.' using errcode = '54000';
  end if;
  insert into private.billing_session_requests (user_id, kind) values (p_user_id, 'play_prepare');

  insert into private.google_play_account_links (user_id, account_hash)
  values (p_user_id, p_account_hash)
  on conflict (user_id) do update set account_hash = excluded.account_hash;

  return jsonb_build_object(
    'eligible', true,
    'user_id', p_user_id,
    'university_id', v_p.university_id,
    'plan', p_plan,
    'obfuscated_account_id', p_account_hash
  );
end;
$$;
revoke all on function public.play_prepare_purchase(uuid, text, text) from public, anon, authenticated;
grant execute on function public.play_prepare_purchase(uuid, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- Play Billing RPC 2: Lookup user & plan for an RTDN token or obfuscated account.
-- Service-role only.
-- -----------------------------------------------------------------------------
create or replace function public.play_lookup_user_for_token(
  p_token_hash            text,
  p_obfuscated_account_id text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_purchase private.google_play_purchases;
  v_user_id  uuid;
begin
  if p_token_hash is not null then
    select * into v_purchase from private.google_play_purchases where token_hash = p_token_hash;
    if found then
      return jsonb_build_object(
        'found', true,
        'user_id', v_purchase.user_id,
        'plan', v_purchase.plan,
        'acknowledged', v_purchase.acknowledged,
        'last_event_time_ms', v_purchase.last_event_time_ms
      );
    end if;
  end if;

  if p_obfuscated_account_id is not null and p_obfuscated_account_id ~ '^[0-9a-f]{64}$' then
    select l.user_id into v_user_id
    from private.google_play_account_links l
    where l.account_hash = p_obfuscated_account_id;
    if found then
      return jsonb_build_object(
        'found', true,
        'user_id', v_user_id,
        'plan', null,
        'acknowledged', false,
        'last_event_time_ms', 0
      );
    end if;
  end if;

  return jsonb_build_object('found', false);
end;
$$;
revoke all on function public.play_lookup_user_for_token(text, text) from public, anon, authenticated;
grant execute on function public.play_lookup_user_for_token(text, text) to service_role;

-- -----------------------------------------------------------------------------
-- Play Billing RPC 3: Apply one server-verified Google Play subscription state.
-- Idempotent per event_id, order-safe per last_event_time_ms, and concurrency-
-- safe via FOR UPDATE lock on public.profiles. Service-role only.
-- -----------------------------------------------------------------------------
create or replace function public.play_apply_subscription(
  p_event_id             text,
  p_notification_type    integer,
  p_event_time_ms        bigint,
  p_user_id              uuid,
  p_plan                 text,
  p_package_name         text,
  p_product_id           text,
  p_base_plan_id         text,
  p_purchase_token       text,
  p_token_hash           text,
  p_latest_order_id      text,
  p_linked_token_hash    text,
  p_subscription_state   text,
  p_status               text,
  p_starts_at            timestamptz,
  p_current_period_end   timestamptz,
  p_cancel_at_period_end boolean,
  p_acknowledged         boolean,
  p_end_reason           text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p            public.profiles;
  v_existing     private.google_play_purchases;
  v_provider_ref text := 'gp_' || p_token_hash;
  v_starts       timestamptz := coalesce(p_starts_at, now());
  v_ends         timestamptz;
  v_ended_at     timestamptz;
  v_is_revoked   boolean := p_subscription_state in ('SUBSCRIPTION_STATE_EXPIRED', 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED')
                            or p_notification_type = 12;
  v_old_starts   timestamptz;
begin
  if p_plan not in ('active_alum', 'active_member') then
    return 'ignored_unknown_plan';
  end if;
  if p_status not in ('active', 'past_due', 'canceled', 'expired') then
    return 'ignored_invalid_status';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return 'ignored_invalid_token';
  end if;

  -- 1. Idempotency: each event applied at most once.
  insert into private.google_play_events (event_id, notification_type, token_hash, event_time_ms)
  values (p_event_id, p_notification_type, p_token_hash, p_event_time_ms)
  on conflict (event_id) do nothing;
  if not found then
    return 'duplicate';
  end if;
  delete from private.google_play_events where received_at < now() - interval '90 days';

  if p_user_id is null then
    update private.google_play_events set outcome = 'ignored_unknown_user' where event_id = p_event_id;
    return 'ignored_unknown_user';
  end if;

  -- 2. Lock the user row to serialize concurrent verify / RTDN / Stripe events.
  select * into v_p from public.profiles p where p.id = p_user_id for update;
  if not found then
    update private.google_play_events set outcome = 'ignored_unknown_user' where event_id = p_event_id;
    return 'ignored_unknown_user';
  end if;

  -- 3. Check purchase token ownership & event ordering.
  select * into v_existing
  from private.google_play_purchases
  where token_hash = p_token_hash
  for update;

  if found then
    if v_existing.user_id <> p_user_id then
      update private.google_play_events set outcome = 'token_owned_by_another_user' where event_id = p_event_id;
      return 'token_owned_by_another_user';
    end if;
    if p_event_time_ms < v_existing.last_event_time_ms and not v_is_revoked then
      update private.google_play_events set outcome = 'ignored_stale' where event_id = p_event_id;
      return 'ignored_stale';
    end if;
  end if;

  -- 4. Eligibility & cross-provider duplicate guard on activation.
  if p_status = 'active' then
    if p_plan = 'active_alum' then
      if v_p.account_type not in ('alumni', 'active_alum') or v_p.verification_status <> 'verified' then
        update private.google_play_events set outcome = 'ignored_ineligible' where event_id = p_event_id;
        return 'ignored_ineligible';
      end if;
      if exists (
        select 1 from public.alumni_memberships m
        where m.user_id = p_user_id
          and m.source <> 'google_play'
          and (
            (m.status = 'active' and (m.ends_at is null or m.ends_at > now()))
            or m.status = 'past_due'
          )
      ) then
        update private.google_play_events set outcome = 'conflict_other_provider' where event_id = p_event_id;
        return 'conflict_other_provider';
      end if;
    else
      if v_p.account_type not in ('student', 'active_member')
         or v_p.verification_status <> 'verified'
         or not private.is_approved_active_member(p_user_id) then
        update private.google_play_events set outcome = 'ignored_ineligible' where event_id = p_event_id;
        return 'ignored_ineligible';
      end if;
      if exists (
        select 1 from public.active_member_memberships m
        where m.user_id = p_user_id
          and m.source <> 'google_play'
          and (
            (m.status = 'active' and (m.ends_at is null or m.ends_at > now()))
            or m.status = 'past_due'
          )
      ) then
        update private.google_play_events set outcome = 'conflict_other_provider' where event_id = p_event_id;
        return 'conflict_other_provider';
      end if;
    end if;
  end if;

  -- 5. Handle linked purchase token (subscription replacement / resignup).
  if p_linked_token_hash is not null and p_linked_token_hash <> p_token_hash then
    if p_plan = 'active_alum' then
      update public.alumni_memberships
         set status = 'canceled',
             cancel_at_period_end = true,
             ended_at = coalesce(ended_at, now()),
             end_reason = coalesce(end_reason, 'replaced_by_linked_purchase')
       where source = 'google_play'
         and provider_ref = 'gp_' || p_linked_token_hash
         and status in ('active', 'past_due');
    else
      update public.active_member_memberships
         set status = 'canceled',
             cancel_at_period_end = true,
             ended_at = coalesce(ended_at, now()),
             end_reason = coalesce(end_reason, 'replaced_by_linked_purchase')
       where source = 'google_play'
         and provider_ref = 'gp_' || p_linked_token_hash
         and status in ('active', 'past_due');
    end if;
  end if;

  -- 6. Upsert private.google_play_purchases record.
  insert into private.google_play_purchases (
    token_hash, purchase_token, user_id, plan, package_name, product_id,
    base_plan_id, latest_order_id, linked_purchase_token_hash,
    subscription_state, acknowledged, last_event_time_ms
  )
  values (
    p_token_hash, p_purchase_token, p_user_id, p_plan, p_package_name, p_product_id,
    p_base_plan_id, p_latest_order_id,
    case when exists (select 1 from private.google_play_purchases where token_hash = p_linked_token_hash)
         then p_linked_token_hash else null end,
    p_subscription_state, coalesce(p_acknowledged, false), greatest(coalesce(p_event_time_ms, 0), 0)
  )
  on conflict (token_hash) do update
    set latest_order_id    = coalesce(excluded.latest_order_id, private.google_play_purchases.latest_order_id),
        base_plan_id       = coalesce(excluded.base_plan_id, private.google_play_purchases.base_plan_id),
        subscription_state = excluded.subscription_state,
        acknowledged       = private.google_play_purchases.acknowledged or excluded.acknowledged,
        last_event_time_ms = greatest(private.google_play_purchases.last_event_time_ms, excluded.last_event_time_ms);

  -- 7. Compute ends_at / ended_at while preserving period check (ends_at > starts_at).
  if p_plan = 'active_alum' then
    select m.starts_at into v_old_starts
    from public.alumni_memberships m
    where m.source = 'google_play' and m.provider_ref = v_provider_ref;
  else
    select m.starts_at into v_old_starts
    from public.active_member_memberships m
    where m.source = 'google_play' and m.provider_ref = v_provider_ref;
  end if;

  v_starts := coalesce(v_old_starts, v_starts);

  if p_status = 'active' then
    if p_cancel_at_period_end then
      v_ends := p_current_period_end;
    elsif p_current_period_end is not null then
      -- 3-day grace window for delayed renewal RTDNs, matching Stripe.
      v_ends := p_current_period_end + interval '3 days';
    else
      v_ends := null;
    end if;
    v_ended_at := null;
  elsif p_status = 'past_due' then
    v_ends := p_current_period_end;
    v_ended_at := null;
  else
    -- canceled or expired
    v_ended_at := now();
    v_ends := coalesce(least(coalesce(p_current_period_end, now()), now()), now());
  end if;

  if v_ends is not null and v_ends <= v_starts then
    v_ends := v_starts + interval '1 second';
  end if;

  -- 8. Upsert the membership row (existing triggers sync account_type & notify).
  if p_plan = 'active_alum' then
    insert into public.alumni_memberships (
      user_id, university_id, source, status, starts_at, ends_at,
      provider_ref, cancel_at_period_end, current_period_end, ended_at, end_reason
    )
    values (
      p_user_id, v_p.university_id, 'google_play', p_status, v_starts, v_ends,
      v_provider_ref, coalesce(p_cancel_at_period_end, false), p_current_period_end,
      v_ended_at, left(p_end_reason, 300)
    )
    on conflict (source, provider_ref) where provider_ref is not null do update
      set status               = excluded.status,
          ends_at              = excluded.ends_at,
          cancel_at_period_end = excluded.cancel_at_period_end,
          current_period_end   = excluded.current_period_end,
          ended_at             = case when excluded.status in ('canceled', 'expired')
                                      then coalesce(public.alumni_memberships.ended_at, excluded.ended_at)
                                      else null end,
          end_reason           = case when excluded.status in ('canceled', 'expired')
                                      then coalesce(excluded.end_reason, public.alumni_memberships.end_reason)
                                      else null end;
  else
    insert into public.active_member_memberships (
      user_id, university_id, source, status, starts_at, ends_at,
      provider_ref, cancel_at_period_end, current_period_end, ended_at, end_reason
    )
    values (
      p_user_id, v_p.university_id, 'google_play', p_status, v_starts, v_ends,
      v_provider_ref, coalesce(p_cancel_at_period_end, false), p_current_period_end,
      v_ended_at, left(p_end_reason, 300)
    )
    on conflict (source, provider_ref) do update
      set status               = excluded.status,
          ends_at              = excluded.ends_at,
          cancel_at_period_end = excluded.cancel_at_period_end,
          current_period_end   = excluded.current_period_end,
          ended_at             = case when excluded.status in ('canceled', 'expired')
                                      then coalesce(public.active_member_memberships.ended_at, excluded.ended_at)
                                      else null end,
          end_reason           = case when excluded.status in ('canceled', 'expired')
                                      then coalesce(excluded.end_reason, public.active_member_memberships.end_reason)
                                      else null end;
  end if;

  update private.google_play_events set outcome = 'applied' where event_id = p_event_id;
  return 'applied';
end;
$$;
revoke all on function public.play_apply_subscription(
  text, integer, bigint, uuid, text, text, text, text, text, text,
  text, text, text, text, timestamptz, timestamptz, boolean, boolean, text
) from public, anon, authenticated;
grant execute on function public.play_apply_subscription(
  text, integer, bigint, uuid, text, text, text, text, text, text,
  text, text, text, text, timestamptz, timestamptz, boolean, boolean, text
) to service_role;

-- -----------------------------------------------------------------------------
-- Play Billing RPC 4: Mark a verified purchase token acknowledged after server
-- calls Google Play :acknowledge. Service-role only.
-- -----------------------------------------------------------------------------
create or replace function public.play_mark_acknowledged(p_token_hash text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.google_play_purchases
     set acknowledged = true
   where token_hash = p_token_hash;
$$;
revoke all on function public.play_mark_acknowledged(text) from public, anon, authenticated;
grant execute on function public.play_mark_acknowledged(text) to service_role;

-- -----------------------------------------------------------------------------
-- Update delete_my_account() so users with an auto-renewing Google Play
-- subscription must cancel in Google Play first (prevents silent rebilling).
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
  v_source text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- F-04: App Owners cannot silently delete themselves.
  if exists (
    select 1 from public.app_owners ao
    where ao.user_id = v_uid and ao.revoked_at is null
  ) then
    raise exception 'App Owners can''t delete their own account. Have another Owner remove your owner access first.'
      using errcode = '42501';
  end if;

  -- F-04: Organization owners must transfer or close active organizations first.
  if exists (
    select 1 from public.organizations o
    where o.owner_id = v_uid and o.status = 'active'
  ) then
    raise exception 'You own an active organization. Transfer ownership or archive it before deleting your account.'
      using errcode = '23514';
  end if;

  -- F-01: Block self-service deletion while actively suspended or restricted from The Yard.
  if exists (
    select 1 from public.member_suspensions s
    where s.user_id = v_uid
      and s.lifted_at is null
      and (s.ends_at is null or s.ends_at > now())
  ) then
    raise exception 'Accounts with an active suspension can''t be deleted in-app. Contact support for help.'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.yard_restrictions r
    where r.user_id = v_uid
      and r.lifted_at is null
      and (r.ends_at is null or r.ends_at > now())
  ) then
    raise exception 'Accounts with an active Yard restriction can''t be deleted in-app. Contact support for help.'
      using errcode = '42501';
  end if;

  -- F-23 + Play Billing: Block deletion while any paid subscription (Stripe or Google Play) would still renew.
  select m.source into v_source
  from public.alumni_memberships m
  where m.user_id = v_uid
    and m.source in ('stripe', 'google_play')
    and m.status in ('active', 'past_due')
    and not m.cancel_at_period_end
  limit 1;
  if found then
    if v_source = 'google_play' then
      raise exception 'Cancel your Active Alum membership in Google Play first, so you aren''t charged again. Then you can delete your account.'
        using errcode = '23514';
    end if;
    raise exception 'Cancel your Active Alum membership in Manage membership first, so you aren''t charged again. Then you can delete your account.'
      using errcode = '23514';
  end if;

  select m.source into v_source
  from public.active_member_memberships m
  where m.user_id = v_uid
    and m.source in ('stripe', 'google_play')
    and m.status in ('active', 'past_due')
    and not m.cancel_at_period_end
  limit 1;
  if found then
    if v_source = 'google_play' then
      raise exception 'Cancel your Active Member subscription in Google Play first, so you aren''t charged again. Then you can delete your account.'
        using errcode = '23514';
    end if;
    raise exception 'Cancel your Active Member subscription in Manage subscription first, so you aren''t charged again. Then you can delete your account.'
      using errcode = '23514';
  end if;

  select university_id into v_university from public.profiles where id = v_uid;

  -- Clean up unpublished drafts by this user; published/historical events remain with created_by = null.
  delete from public.events where created_by = v_uid and status = 'draft';

  perform private.write_audit(v_university, 'account.deleted', 'profiles', v_uid::text, '{}'::jsonb);
  delete from auth.users where id = v_uid;
end;
$$;
