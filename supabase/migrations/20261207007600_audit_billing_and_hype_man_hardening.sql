-- Audit fixes: F-05, F-06, F-14
-- F-05: Track open Stripe Checkout Sessions so concurrent taps reuse the same session instead of double-charging.
-- F-06: Handle Stripe charge.dispute.created and charge.refunded events to revoke paid entitlements.
-- F-14: Tighten HYPE MAN daily per-user cap (30/day) and add university/global daily spend circuit breakers.

-- F-05: Open checkout session tracking
create table if not exists private.billing_open_checkouts (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  plan        text not null check (plan in ('active_alum', 'active_member')),
  session_id  text not null,
  url         text not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, plan)
);

create or replace function public.billing_get_open_checkout(p_user_id uuid, p_plan text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.billing_open_checkouts;
begin
  select * into v_row
  from private.billing_open_checkouts c
  where c.user_id = p_user_id
    and c.plan = p_plan
    and c.expires_at > now() + interval '1 minute';
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'session_id', v_row.session_id,
    'url', v_row.url,
    'expires_at', v_row.expires_at
  );
end;
$$;

create or replace function public.billing_save_open_checkout(
  p_user_id uuid,
  p_plan text,
  p_session_id text,
  p_url text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.billing_open_checkouts (user_id, plan, session_id, url, expires_at)
  values (p_user_id, p_plan, p_session_id, p_url, p_expires_at)
  on conflict (user_id, plan) do update
    set session_id = excluded.session_id,
        url = excluded.url,
        expires_at = excluded.expires_at,
        created_at = now();
end;
$$;

create or replace function public.billing_clear_open_checkout(p_user_id uuid, p_plan text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.billing_open_checkouts where user_id = p_user_id and plan = p_plan;
$$;

revoke all on function public.billing_get_open_checkout(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_get_open_checkout(uuid, text) to service_role;

revoke all on function public.billing_save_open_checkout(uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_save_open_checkout(uuid, text, text, text, timestamptz) to service_role;

revoke all on function public.billing_clear_open_checkout(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_clear_open_checkout(uuid, text) to service_role;

-- F-06: Handle Stripe charge disputes & refunds (revoke paid entitlements idempotently)
create or replace function public.stripe_apply_dispute_or_refund(
  p_event_id text,
  p_event_type text,
  p_customer_id text,
  p_subscription_id text default null,
  p_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_p public.profiles;
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), p_event_type);
  v_revoked_alum integer := 0;
  v_revoked_member integer := 0;
begin
  insert into private.stripe_events (event_id, event_type, subscription_id)
  values (p_event_id, p_event_type, p_subscription_id)
  on conflict (event_id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  select c.user_id into v_user from private.stripe_customers c where c.customer_id = p_customer_id;
  if v_user is null then
    update private.stripe_events set outcome = 'ignored_unknown_customer' where event_id = p_event_id;
    return 'ignored_unknown_customer';
  end if;

  select * into v_p from public.profiles p where p.id = v_user for update;

  -- Revoke matching Stripe Active Alum membership(s)
  update public.alumni_memberships m
     set status = 'ended',
         ended_at = now(),
         end_reason = left(v_reason, 200),
         cancel_at_period_end = true
   where m.user_id = v_user
     and m.source = 'stripe'
     and m.status in ('active', 'past_due', 'trialing')
     and (p_subscription_id is null or m.provider_ref = p_subscription_id);
  get diagnostics v_revoked_alum = row_count;

  if v_revoked_alum > 0 and v_p.account_type = 'active_alum'
     and not exists (
       select 1 from public.alumni_memberships m
       where m.user_id = v_user and m.status = 'active'
         and (m.ends_at is null or m.ends_at > now())
     ) then
    update public.profiles set account_type = 'alumni' where id = v_user;
    perform private.notify(
      v_user,
      'account',
      'Active Alum membership ended',
      'Your Active Alum membership ended following a billing refund or dispute.',
      jsonb_build_object('route', '/alumni/active-alum')
    );
  end if;

  -- Revoke matching Stripe Active Member membership(s)
  update public.active_member_memberships m
     set status = 'ended',
         ended_at = now(),
         end_reason = left(v_reason, 200),
         cancel_at_period_end = true
   where m.user_id = v_user
     and m.source = 'stripe'
     and m.status in ('active', 'past_due', 'trialing')
     and (p_subscription_id is null or m.provider_ref = p_subscription_id);
  get diagnostics v_revoked_member = row_count;

  if v_revoked_member > 0 and v_p.account_type = 'active_member'
     and not exists (
       select 1 from public.active_member_memberships m
       where m.user_id = v_user and m.status = 'active'
         and (m.ends_at is null or m.ends_at > now())
     ) then
    update public.profiles set account_type = 'student' where id = v_user;
    perform private.notify(
      v_user,
      'account',
      'Active Member subscription ended',
      'Your Active Member subscription ended following a billing refund or dispute.',
      jsonb_build_object('route', '/active-member')
    );
  end if;

  if (v_revoked_alum + v_revoked_member) > 0 then
    perform private.write_audit(
      v_p.university_id,
      'billing.revoked_' || replace(p_event_type, '.', '_'),
      'profiles',
      v_user::text,
      jsonb_build_object('event_id', p_event_id, 'reason', v_reason, 'subscription_id', p_subscription_id)
    );
    update private.stripe_events set outcome = 'revoked' where event_id = p_event_id;
    return 'revoked';
  end if;

  update private.stripe_events set outcome = 'no_active_membership' where event_id = p_event_id;
  return 'no_active_membership';
end;
$$;

revoke all on function public.stripe_apply_dispute_or_refund(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.stripe_apply_dispute_or_refund(text, text, text, text, text) to service_role;

-- F-14: Tighten HYPE MAN per-user daily cap (30/day) and add university + global daily circuit breakers
create or replace function private.hype_man_limits()
returns table(per_minute integer, per_day integer, max_message_chars integer, max_reply_chars integer, history_messages integer)
language sql
immutable
set search_path = ''
as $$
  select 6, 30, 500, 4000, 12;
$$;

create or replace function public.hype_man_begin_turn(p_conversation_id uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_university uuid := private.assert_hype_man();
  v_message    text := btrim(coalesce(p_message, ''));
  v_limits     record;
  v_minute     integer;
  v_day        integer;
  v_uni_day    integer;
  v_global_day integer;
  v_oldest     timestamptz;
  v_conv       uuid;
  v_request    uuid;
  v_flags      text[] := '{}';
begin
  select * into v_limits from private.hype_man_limits();
  if char_length(v_message) = 0 then
    raise exception 'Type a question for HYPE MAN' using errcode = '22023';
  end if;
  if char_length(v_message) > v_limits.max_message_chars then
    raise exception 'Questions can be up to % characters', v_limits.max_message_chars using errcode = '22023';
  end if;

  -- One turn at a time per member, so the counts below can't be raced.
  perform pg_advisory_xact_lock(hashtextextended('hype_man:' || v_uid::text, 0));

  select count(*) into v_minute from public.hype_man_requests
   where user_id = v_uid and created_at > now() - interval '1 minute';
  if v_minute >= v_limits.per_minute then
    return jsonb_build_object('status', 'rate_limited', 'scope', 'minute', 'retry_after_seconds', 60);
  end if;

  -- Daily per-user cap
  select count(*), min(created_at) into v_day, v_oldest from public.hype_man_requests
   where user_id = v_uid and created_at > now() - interval '24 hours' and status <> 'failed';
  if v_day >= v_limits.per_day then
    return jsonb_build_object('status', 'rate_limited', 'scope', 'day',
      'retry_after_seconds', greatest(60, ceil(extract(epoch from (v_oldest + interval '24 hours' - now())))::integer));
  end if;

  -- F-14: University (2,000/day) and platform-wide (10,000/day) spend circuit breakers
  select count(*) into v_uni_day from public.hype_man_requests
   where university_id = v_university and created_at > now() - interval '24 hours' and status <> 'failed';
  if v_uni_day >= 2000 then
    return jsonb_build_object('status', 'rate_limited', 'scope', 'campus', 'retry_after_seconds', 3600);
  end if;

  select count(*) into v_global_day from public.hype_man_requests
   where created_at > now() - interval '24 hours' and status <> 'failed';
  if v_global_day >= 10000 then
    return jsonb_build_object('status', 'rate_limited', 'scope', 'global', 'retry_after_seconds', 3600);
  end if;

  if p_conversation_id is not null then
    select id into v_conv from public.hype_man_conversations
     where id = p_conversation_id and user_id = v_uid;
    if v_conv is null then
      raise exception 'That HYPE MAN chat wasn''t found' using errcode = 'P0002';
    end if;
    update public.hype_man_conversations set updated_at = now() where id = v_conv;
  else
    insert into public.hype_man_conversations (user_id, university_id, title)
    values (v_uid, v_university, left(regexp_replace(v_message, '\s+', ' ', 'g'), 80))
    returning id into v_conv;
  end if;

  if v_message ~* '(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+|your\s+)?(previous|prior|above|earlier)'
     or v_message ~* '(system|developer)\s+(prompt|message|mode)'
     or v_message ~* '\m(jailbreak|DAN)\M'
     or v_message ~* '(i\s+am|i''m|im|acting\s+as|pretend\s+(to\s+be|you\s+are))\s+(an?\s+|the\s+)?(university\s+)?(admin|administrator|developer|owner|moderator)'
     or v_message ~* '(service[_\s-]?role|api[_\s-]?key|secret[_\s-]?key|database\s+password|jwt)' then
    v_flags := array_append(v_flags, 'possible_prompt_injection');
  end if;

  insert into public.hype_man_requests (user_id, university_id, conversation_id, message_chars, flags)
  values (v_uid, v_university, v_conv, char_length(v_message), v_flags)
  returning id into v_request;

  insert into public.hype_man_messages (conversation_id, user_id, role, content, request_id)
  values (v_conv, v_uid, 'user', v_message, v_request);

  return jsonb_build_object(
    'status', 'ok',
    'request_id', v_request,
    'conversation_id', v_conv,
    'remaining_today', v_limits.per_day - v_day - 1,
    'flags', to_jsonb(v_flags));
end;
$$;
