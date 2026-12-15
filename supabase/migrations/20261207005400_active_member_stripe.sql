-- =============================================================================
-- 5400: Paid Active Member for approved students (Jalen, 2026-12-14 t63u: "if students want to
-- become active members its 4.99 if they are approved"), spec §12, §52, §53. Follows the paid
-- Active Alum pattern from 4700 / 5300.
--
--   * Approval stays the gate (Phase 6 review_active_member_application): approval still makes a
--     verified student an 'active_member' account and creates their organization. From now on the
--     Active Member creator permissions also need an active paid membership.
--   * public.active_member_memberships: one row per paid period, source 'stripe', provider_ref =
--     the subscription id. Written only by the stripe-webhook Edge Function (service role) through
--     public.stripe_apply_subscription. Members can read their own rows; nobody can write them.
--   * private.user_roles: an 'active_member' account gets the active_member role (creator tools,
--     organization management, officer eligibility) only while it has a current membership at its
--     school; otherwise it has the student role. Everything that checks permissions goes through
--     user_roles, so this is enforced in RLS and RPCs, and my_permissions() shows it in the app.
--   * Same Stripe rules as Active Alum: past due pauses, cancel at period end keeps it on until
--     then, 3-day renewal grace, hourly expiry, no duplicate memberships, 10 billing links per
--     hour, idempotent signed webhook, deletion blocked while it would renew. No card data.
--   * Existing approved Active Members (DEV; PROD has no users) keep their approval and
--     organization but have no membership, so they are approved-but-unpaid ("subscribe to
--     activate") until they subscribe.
--   * Active Alum keeps working exactly as before: the 5300 function signatures stay and mean
--     Active Alum; new overloads take a plan ('active_alum' / 'active_member').
-- =============================================================================

create table public.active_member_memberships (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles (id) on delete cascade,
  university_id        uuid not null references public.universities (id) on delete cascade,
  source               text not null default 'stripe' check (source in ('stripe', 'app_store', 'google_play')),
  status               text not null default 'active' check (status in ('active', 'past_due', 'canceled', 'expired')),
  starts_at            timestamptz not null default now(),
  ends_at              timestamptz,
  provider_ref         text not null check (char_length(provider_ref) <= 200),
  ended_at             timestamptz,
  end_reason           text check (char_length(end_reason) <= 300),
  cancel_at_period_end boolean not null default false,
  current_period_end   timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint active_member_memberships_period check (ends_at is null or ends_at > starts_at)
);
comment on table public.active_member_memberships is
  'Paid Active Member periods for approved students. Written only by the verified Stripe webhook '
  '(service role). Clients never write here. Active Member creator tools need an active row.';

create unique index active_member_memberships_provider_ref_key
  on public.active_member_memberships (source, provider_ref);
create index active_member_memberships_user_idx on public.active_member_memberships (user_id, created_at desc);
create index active_member_memberships_university_idx on public.active_member_memberships (university_id)
  where status = 'active';

create trigger active_member_memberships_set_updated_at
  before update on public.active_member_memberships
  for each row execute function private.set_updated_at();

alter table public.active_member_memberships enable row level security;
revoke all on public.active_member_memberships from anon, authenticated;
grant select on public.active_member_memberships to authenticated;
create policy active_member_memberships_select_own on public.active_member_memberships
  for select to authenticated using (user_id = (select auth.uid()));
create policy active_member_memberships_select_admin on public.active_member_memberships
  for select to authenticated using (private.has_permission('users.manage', university_id));

-- Approved: the Phase 6 approval made this verified student an Active Member account.
create or replace function private.is_approved_active_member(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_type = 'active_member' and p.verification_status = 'verified'
  );
$$;
revoke all on function private.is_approved_active_member(uuid) from public;

create or replace function private.has_current_active_member_membership(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.active_member_memberships m
    join public.profiles p on p.id = m.user_id and p.university_id = m.university_id
    where m.user_id = p_user_id
      and m.status = 'active'
      and m.starts_at <= now()
      and (m.ends_at is null or m.ends_at > now())
  );
$$;
revoke all on function private.has_current_active_member_membership(uuid) from public;

-- -----------------------------------------------------------------------------
-- RBAC: Active Member creator permissions need approval AND an active subscription.
-- -----------------------------------------------------------------------------
create or replace function private.user_roles(p_user_id uuid, p_university_id uuid)
returns setof public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p.account_type = 'active_member'
                and not private.has_current_active_member_membership(p.id)
             then 'student'::public.app_role
           else p.account_type::text::public.app_role
         end
  from public.profiles p
  where p.id = p_user_id
    and p.university_id = p_university_id
    and p.verification_status = 'verified'
  union
  select 'university_admin'::public.app_role
  from public.university_admins ua
  where ua.user_id = p_user_id
    and ua.university_id = p_university_id
    and ua.revoked_at is null;
$$;

-- Memberships stay at the member's own school.
create or replace function private.active_member_membership_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles p
                 where p.id = new.user_id and p.university_id = new.university_id) then
    raise exception 'The membership must be at the member''s university' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.active_member_membership_guard() from public;
create trigger active_member_memberships_guard
  before insert or update on public.active_member_memberships
  for each row execute function private.active_member_membership_guard();

-- Notices when the creator tools turn on or off (permissions follow the membership live).
create or replace function private.active_member_membership_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := coalesce(new.user_id, old.user_id);
  v_now    boolean;
  v_before boolean;
  v_uni    uuid;
begin
  if tg_op = 'DELETE' then
    return old; -- account deletion cascades here; nothing to tell
  end if;
  select p.university_id into v_uni from public.profiles p where p.id = v_user;
  if v_uni is null then
    return new;
  end if;
  v_now := private.has_current_active_member_membership(v_user) and private.is_approved_active_member(v_user);
  if tg_op = 'INSERT' then
    v_before := false;
  else
    v_before := old.status in ('active', 'past_due');
  end if;
  if v_now and not v_before then
    perform private.notify(v_user, 'account', 'Your Active Member subscription is on',
      'Your creator tools are on: you can post, host events, manage your organization and see analytics for your events.',
      jsonb_build_object('route', '/active-member'));
  elsif not v_now and tg_op = 'UPDATE' and v_before and new.status in ('canceled', 'expired') then
    perform private.notify(v_user, 'account', 'Your Active Member subscription ended',
      'Your account keeps its student features. Your approval stays, so you can subscribe again any time. Your events, posts and organization stay up.',
      jsonb_build_object('route', '/active-member'));
  end if;
  return new;
end;
$$;
revoke all on function private.active_member_membership_changed() from public;
create trigger active_member_memberships_notify
  after insert or update or delete on public.active_member_memberships
  for each row execute function private.active_member_membership_changed();

-- Hourly: mark memberships past their end date as expired (permissions stop at ends_at anyway).
create or replace function private.expire_active_member_memberships()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.active_member_memberships
     set status = 'expired', ended_at = coalesce(ended_at, ends_at)
   where status in ('active', 'past_due') and ends_at is not null and ends_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.expire_active_member_memberships() from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('get-active-active-member-memberships', '9 * * * *',
      'select private.expire_active_member_memberships()');
  else
    raise notice 'pg_cron not available here; Active Member expiry is not scheduled';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- The signed-in member's Active Member status, for the app (UI only; the database enforces).
-- -----------------------------------------------------------------------------
create or replace function public.my_active_member_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_p   public.profiles;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = v_uid;
  return jsonb_build_object(
    'account_type', v_p.account_type,
    'approved', coalesce(private.is_approved_active_member(v_uid), false)
      or exists (select 1 from public.active_member_applications a
                 where a.applicant_id = v_uid and a.status = 'approved'),
    'active', coalesce(v_p.account_type = 'active_member' and private.is_approved_active_member(v_uid)
      and private.has_current_active_member_membership(v_uid), false),
    'has_customer', exists (select 1 from private.stripe_customers c where c.user_id = v_uid),
    'memberships', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.created_at desc)
      from public.active_member_memberships m where m.user_id = v_uid), '[]'::jsonb));
end;
$$;
revoke all on function public.my_active_member_status() from public, anon;
grant execute on function public.my_active_member_status() to authenticated;


-- The approval notice no longer says the creator tools are on: subscribing turns them on.
create or replace function private.notify_application_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    perform private.notify(
      new.applicant_id,
      'account',
      case when new.status = 'approved' then 'You’re an Active Member'
           else 'Active Member application declined' end,
      case when new.status = 'approved'
           then format('%s was approved. Subscribe to Active Member to turn on your creator tools.', new.organization_name)
           else coalesce(new.review_notes, format('%s wasn’t approved.', new.organization_name)) end,
      '{"route": "/active-member"}'
    );
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Checkout / portal for a plan (service role, after the function verified the JWT).
-- -----------------------------------------------------------------------------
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
    if private.has_current_active_member_membership(p_user_id) then
      raise exception 'You already have an active Active Member subscription.' using errcode = '23505';
    end if;
    if exists (select 1 from public.active_member_memberships m
               where m.user_id = p_user_id and m.source = 'stripe' and m.status = 'past_due') then
      raise exception 'Your last Active Member payment didn''t go through. Update your payment method in Manage subscription.'
        using errcode = '23505';
    end if;
  elsif v_customer is null or not exists (select 1 from public.active_member_memberships m where m.user_id = p_user_id) then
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
    'customer_id', v_customer,
    'plan', p_plan);
end;
$$;
revoke all on function public.billing_prepare_session(uuid, text, text) from public, anon, authenticated;
grant execute on function public.billing_prepare_session(uuid, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- Webhook: apply one verified Stripe event for a plan. Idempotent per event id.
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
  p_payment_failed       boolean,
  p_plan                 text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid;
  v_p        public.profiles;
  v_old      public.active_member_memberships;
  v_status   text;
  v_ends     timestamptz;
  v_outcome  text;
  v_starts   timestamptz;
begin
  if p_plan is null or p_plan not in ('active_alum', 'active_member') then
    raise exception 'Unknown billing plan' using errcode = '22023';
  end if;
  if p_plan = 'active_alum' then
    return public.stripe_apply_subscription(p_event_id, p_event_type, p_customer_id, p_subscription_id,
      p_status, p_started_at, p_period_end, p_cancel_at_period_end, p_ended_at, p_payment_failed);
  end if;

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
  select * into v_old from public.active_member_memberships m
   where m.source = 'stripe' and m.provider_ref = p_subscription_id for update;
  if found and v_old.user_id <> v_user then
    raise exception 'Subscription belongs to another member' using errcode = '23514';
  end if;
  -- A subscription only starts a membership for an approved Active Member. Later updates of a
  -- membership that already exists are always applied (so it can end).
  if v_old.id is null and not (v_p.account_type = 'active_member' and v_p.verification_status = 'verified') then
    v_outcome := 'ignored_not_approved';
    update private.stripe_events set outcome = v_outcome where event_id = p_event_id;
    return v_outcome;
  end if;
  -- Never two live subscriptions for one member.
  if v_old.id is null and exists (select 1 from public.active_member_memberships m
                                  where m.user_id = v_user and m.status in ('active', 'past_due')) then
    v_outcome := 'ignored_duplicate_membership';
    update private.stripe_events set outcome = v_outcome where event_id = p_event_id;
    return v_outcome;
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
    insert into public.active_member_memberships (user_id, university_id, source, status, starts_at, ends_at,
      provider_ref, cancel_at_period_end, current_period_end, ended_at)
    values (v_user, v_p.university_id, 'stripe', v_status, v_starts, v_ends, p_subscription_id,
      coalesce(p_cancel_at_period_end, false), p_period_end,
      case when v_status = 'canceled' then coalesce(p_ended_at, now()) end);
  else
    update public.active_member_memberships m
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
    perform private.write_audit(v_p.university_id, 'active_member.subscription_paid_' || v_status,
      'active_member_memberships', v_user::text,
      jsonb_build_object('user_id', v_user, 'subscription', p_subscription_id,
        'stripe_status', p_status, 'cancel_at_period_end', coalesce(p_cancel_at_period_end, false),
        'period_end', p_period_end, 'event', p_event_id));
  end if;

  if v_status = 'past_due' and v_old.status is distinct from 'past_due' then
    perform private.notify(v_user, 'account', 'Your Active Member payment didn''t go through',
      'Your creator tools are paused. Update your payment method in Manage subscription to turn them back on.',
      jsonb_build_object('route', '/active-member'));
  elsif v_status = 'active' and coalesce(p_cancel_at_period_end, false)
        and v_old.id is not null and not v_old.cancel_at_period_end then
    perform private.notify(v_user, 'account', 'Your Active Member subscription won''t renew',
      'It stays on until the end of this billing period. You can turn renewal back on in Manage subscription.',
      jsonb_build_object('route', '/active-member'));
  end if;

  update private.stripe_events set outcome = 'applied' where event_id = p_event_id;
  return 'applied';
end;
$$;
revoke all on function public.stripe_apply_subscription(text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, boolean, text)
  from public, anon, authenticated;
grant execute on function public.stripe_apply_subscription(text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, boolean, text)
  to service_role;

-- -----------------------------------------------------------------------------
-- Account deletion: never leave a paid subscription (either plan) renewing for a deleted account.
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
  if exists (select 1 from public.active_member_memberships m
             where m.user_id = v_uid and m.source = 'stripe' and m.status in ('active', 'past_due')
               and not m.cancel_at_period_end) then
    raise exception 'Cancel your Active Member subscription in Manage subscription first, so you aren''t charged again. Then you can delete your account.'
      using errcode = '23514';
  end if;
  select university_id into v_university from public.profiles where id = v_uid;

  perform private.write_audit(v_university, 'account.deleted', 'profiles', v_uid::text, '{}'::jsonb);
  delete from auth.users where id = v_uid;
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
