-- 5000: Push notifications (spec §32, roadmap Phase 12 "Push notifications").
--
-- Push is a second delivery channel for the in-app notifications that already exist. Nothing new
-- creates notifications here: every row private.notify() writes can also go to the member's phones.
--
--   * public.push_tokens: Expo push tokens, one row per device. Written only through
--     register_push_token / unregister_push_token (a token moves to whoever registers it last, so
--     a shared phone never gets the previous member's notifications).
--   * notification_preferences.push_enabled: per-category push switch (in-app stays as it was).
--   * public.notification_settings: master push switch and optional quiet hours (campus time).
--   * private.push_outbox: one row per notification per device, filled by a trigger on
--     public.notifications; private.dispatch_push() (pg_cron, every minute) sends them through the
--     Expo push service with pg_net, reads the tickets, then the receipts, disables tokens Expo
--     reports as DeviceNotRegistered and records every other error (InvalidCredentials when the
--     APNs key / FCM credentials are missing, MessageRateExceeded, ...). Nothing is marked sent
--     unless Expo accepted it.
--   * Lock-screen privacy: pushes carry the title, a body only for categories without personal
--     details, and data = {route, notification_id}. Never locations, coordinates or reasons.
--   * admin_push_delivery_summary(days): totals only, for people who send announcements or manage
--     university settings.

-- -----------------------------------------------------------------------------
-- pg_net (Supabase). Plain PostgreSQL (CI) has no pg_net: the dispatcher then does nothing.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  else
    raise notice 'pg_net not available here; push dispatch is disabled';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Preferences and settings
-- -----------------------------------------------------------------------------
alter table public.notification_preferences
  add column push_enabled boolean not null default true;

comment on column public.notification_preferences.push_enabled is
  'Send this category to the member''s phones too. Only applies while in_app_enabled is on.';

create table public.notification_settings (
  user_id             uuid primary key references public.profiles (id) on delete cascade,
  push_enabled        boolean not null default true,
  quiet_hours_enabled boolean not null default false,
  quiet_start         time not null default '22:00',
  quiet_end           time not null default '07:00',
  updated_at          timestamptz not null default now(),
  constraint notification_settings_quiet_window check (quiet_start <> quiet_end),
  constraint notification_settings_whole_minutes check (
    date_trunc('minute', quiet_start) = quiet_start and date_trunc('minute', quiet_end) = quiet_end)
);

comment on table public.notification_settings is
  'Per-member push settings: master switch and quiet hours (campus time zone). Missing row = defaults.';

create trigger notification_settings_set_updated_at
  before update on public.notification_settings
  for each row execute function private.set_updated_at();

alter table public.notification_settings enable row level security;
create policy "Members manage their own notification settings"
  on public.notification_settings for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
revoke all on public.notification_settings from anon;

-- -----------------------------------------------------------------------------
-- Device tokens
-- -----------------------------------------------------------------------------
create table public.push_tokens (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  token              text not null unique
                     check (token ~ '^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]{8,200}\]$'),
  platform           text not null check (platform in ('ios', 'android')),
  created_at         timestamptz not null default now(),
  last_registered_at timestamptz not null default now(),
  disabled_at        timestamptz,
  disabled_reason    text check (char_length(disabled_reason) <= 80)
);

comment on table public.push_tokens is
  'Expo push tokens (one per device). Written only by register_push_token / unregister_push_token and the dispatcher.';

create index push_tokens_user_idx on public.push_tokens (user_id) where disabled_at is null;

alter table public.push_tokens enable row level security;
create policy "Members see their own devices"
  on public.push_tokens for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members remove their own devices"
  on public.push_tokens for delete to authenticated
  using (user_id = (select auth.uid()));
-- No INSERT / UPDATE policies: register_push_token() is the only writer.
revoke all on public.push_tokens from anon;
revoke insert, update on public.push_tokens from authenticated;

-- -----------------------------------------------------------------------------
-- Outbox (private: clients never see delivery rows)
-- -----------------------------------------------------------------------------
create table private.push_outbox (
  id                 bigint generated always as identity primary key,
  notification_id    uuid not null references public.notifications (id) on delete cascade,
  user_id            uuid not null references public.profiles (id) on delete cascade,
  university_id      uuid references public.universities (id) on delete cascade,
  -- Kept (null) when the device is removed, so delivery totals survive sign-out.
  token_id           uuid references public.push_tokens (id) on delete set null,
  category           public.notification_category not null,
  -- pending -> sending -> sent (Expo accepted) -> delivered (receipt ok) | failed
  -- skipped: never sent on purpose (quiet hours, read in app, push turned off, expired, ...)
  status             text not null default 'pending'
                     check (status in ('pending', 'sending', 'sent', 'delivered', 'failed', 'skipped')),
  not_before         timestamptz not null default now(),
  attempts           integer not null default 0,
  request_id         bigint,
  batch_position     integer,
  ticket_id          text,
  receipt_request_id bigint,
  error              text check (char_length(error) <= 200),
  created_at         timestamptz not null default now(),
  sent_at            timestamptz,
  finished_at        timestamptz,
  unique (notification_id, token_id)
);

create index push_outbox_due_idx on private.push_outbox (not_before) where status = 'pending';
create index push_outbox_sending_idx on private.push_outbox (request_id) where status = 'sending';
create index push_outbox_receipts_idx on private.push_outbox (sent_at) where status = 'sent';
create index push_outbox_receipt_request_idx on private.push_outbox (receipt_request_id)
  where receipt_request_id is not null;
create index push_outbox_user_idx on private.push_outbox (user_id);
create index push_outbox_token_idx on private.push_outbox (token_id);
create index push_outbox_university_created_idx on private.push_outbox (university_id, created_at);
revoke all on private.push_outbox from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

-- End of the member's quiet hours if "now" is inside them (campus time), else null.
create or replace function private.quiet_hours_end(p_user_id uuid, p_at timestamptz default now())
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_set public.notification_settings;
  v_tz text;
  v_local timestamp;
  v_t time;
  v_end timestamp;
begin
  select * into v_set from public.notification_settings s where s.user_id = p_user_id;
  if v_set.user_id is null or not v_set.quiet_hours_enabled then
    return null;
  end if;
  select coalesce(u.timezone, 'America/New_York') into v_tz
  from public.profiles p left join public.universities u on u.id = p.university_id
  where p.id = p_user_id;
  v_local := p_at at time zone coalesce(v_tz, 'America/New_York');
  v_t := v_local::time;
  if v_set.quiet_start < v_set.quiet_end then
    if not (v_t >= v_set.quiet_start and v_t < v_set.quiet_end) then
      return null;
    end if;
  elsif not (v_t >= v_set.quiet_start or v_t < v_set.quiet_end) then
    return null;
  end if;
  v_end := v_local::date + v_set.quiet_end;
  if v_end <= v_local then
    v_end := v_end + interval '1 day';
  end if;
  return v_end at time zone coalesce(v_tz, 'America/New_York');
end;
$$;
revoke all on function private.quiet_hours_end(uuid, timestamptz) from public;

-- Push allowed for this member and category right now (master switch + category switch)?
create or replace function private.push_wanted(p_user_id uuid, p_category public.notification_category)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.push_enabled from public.notification_settings s
                   where s.user_id = p_user_id), true)
     and coalesce((select np.push_enabled and np.in_app_enabled from public.notification_preferences np
                   where np.user_id = p_user_id and np.category = p_category), true);
$$;
revoke all on function private.push_wanted(uuid, public.notification_category) from public;

-- Lock-screen text. Account (decisions, reasons), attendance and The Yard (meetups, offers) only
-- say "open the app"; the full text stays in the in-app notification.
create or replace function private.push_body(p_category public.notification_category, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_category in ('account', 'attendance', 'yard') then 'Open Get Active for the details.'
    else left(coalesce(nullif(btrim(p_body), ''), 'Open Get Active for the details.'), 178)
  end;
$$;
revoke all on function private.push_body(public.notification_category, text) from public;

-- -----------------------------------------------------------------------------
-- Enqueue: every new notification, for every active device of the recipient.
-- -----------------------------------------------------------------------------
create or replace function private.enqueue_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quiet_end timestamptz;
begin
  if not private.push_wanted(new.user_id, new.category) then
    return null;
  end if;
  if not exists (select 1 from public.push_tokens t
                 where t.user_id = new.user_id and t.disabled_at is null) then
    return null;
  end if;
  v_quiet_end := private.quiet_hours_end(new.user_id, now());
  insert into private.push_outbox (notification_id, user_id, university_id, token_id, category,
                                   status, not_before, error, finished_at)
  select new.id, new.user_id, new.university_id, t.id, new.category,
         -- Time-sensitive reminders would be stale after quiet hours: in-app only.
         case when v_quiet_end is not null and new.category in ('event_reminders', 'attendance')
              then 'skipped' else 'pending' end,
         coalesce(v_quiet_end, now()),
         case when v_quiet_end is not null and new.category in ('event_reminders', 'attendance')
              then 'quiet_hours' end,
         case when v_quiet_end is not null and new.category in ('event_reminders', 'attendance')
              then now() end
  from public.push_tokens t
  where t.user_id = new.user_id and t.disabled_at is null
  on conflict (notification_id, token_id) do nothing;
  return null;
end;
$$;
revoke all on function private.enqueue_push() from public;

create trigger notifications_enqueue_push
  after insert on public.notifications
  for each row execute function private.enqueue_push();

-- -----------------------------------------------------------------------------
-- Device registration
-- -----------------------------------------------------------------------------
create or replace function public.register_push_token(p_token text, p_platform text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_token text := btrim(coalesce(p_token, ''));
  v_existing public.push_tokens;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid) then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  if v_token !~ '^(Exponent|Expo)PushToken\[[A-Za-z0-9_-]{8,200}\]$' then
    raise exception 'That isn''t a valid push token' using errcode = '22023';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'Platform must be ios or android' using errcode = '22023';
  end if;

  select * into v_existing from public.push_tokens t where t.token = v_token for update;
  if v_existing.id is not null then
    if v_existing.user_id <> v_uid then
      -- The phone changed hands: nothing queued for the previous member may reach it.
      update private.push_outbox o
         set status = 'skipped', error = 'device_reassigned', finished_at = now()
       where o.token_id = v_existing.id and o.status = 'pending';
    end if;
    update public.push_tokens t
       set user_id = v_uid, platform = p_platform, last_registered_at = now(),
           disabled_at = null, disabled_reason = null
     where t.id = v_existing.id
    returning t.id into v_id;
  else
    insert into public.push_tokens (user_id, token, platform)
    values (v_uid, v_token, p_platform)
    returning id into v_id;
  end if;

  -- At most 10 active devices per member: the least recently registered are turned off.
  update public.push_tokens t
     set disabled_at = now(), disabled_reason = 'device_limit'
   where t.id in (
     select x.id from public.push_tokens x
     where x.user_id = v_uid and x.disabled_at is null
     order by x.last_registered_at desc
     offset 10);
  return v_id;
end;
$$;
revoke all on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;

-- Sign-out on this phone: stop pushes to it (only the owner can remove it).
create or replace function public.unregister_push_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  delete from public.push_tokens t
  where t.token = btrim(coalesce(p_token, '')) and t.user_id = auth.uid();
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.unregister_push_token(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Dispatcher (pg_cron, every minute)
-- -----------------------------------------------------------------------------

-- Optional Expo access token (Expo "enhanced push security"), from Supabase Vault.
create or replace function private.expo_push_headers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if to_regclass('vault.decrypted_secrets') is not null then
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
      into v_secret using 'expo_push_access_token';
  end if;
  return jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json')
         || case when coalesce(v_secret, '') <> ''
                 then jsonb_build_object('Authorization', 'Bearer ' || v_secret)
                 else '{}'::jsonb end;
end;
$$;
revoke all on function private.expo_push_headers() from public;

-- A token Expo says is gone: stop using it.
create or replace function private.disable_push_token(p_token_id uuid, p_reason text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.push_tokens
     set disabled_at = coalesce(disabled_at, now()), disabled_reason = left(p_reason, 80)
   where id = p_token_id;
  update private.push_outbox
     set status = 'skipped', error = 'token_disabled', finished_at = now()
   where token_id = p_token_id and status = 'pending';
$$;
revoke all on function private.disable_push_token(uuid, text) from public;

-- Retry transient failures (timeouts, 429, 5xx) up to 3 attempts, then fail.
create or replace function private.push_retry_or_fail(p_ids bigint[], p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.push_outbox o
     set status = case when o.attempts >= 3 then 'failed' else 'pending' end,
         not_before = now() + make_interval(mins => 2 * o.attempts),
         error = left(p_error, 200),
         request_id = null, batch_position = null,
         finished_at = case when o.attempts >= 3 then now() end
   where o.id = any (p_ids);
$$;
revoke all on function private.push_retry_or_fail(bigint[], text) from public;

-- Step 1: read Expo's answers to earlier send requests (pg_net stores them in net._http_response).
create or replace function private.push_process_tickets()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req record;
  v_resp record;
  v_json jsonb;
  v_ticket jsonb;
  v_row record;
  v_err text;
  v_n integer := 0;
begin
  for v_req in
    select o.request_id, min(o.sent_at) as sent_at, array_agg(o.id) as ids
    from private.push_outbox o
    where o.status = 'sending' and o.request_id is not null
    group by o.request_id
  loop
    execute 'select status_code, content, timed_out, error_msg from net._http_response where id = $1'
      into v_resp using v_req.request_id;
    if v_resp is null then
      -- pg_net drops requests it never ran; give up waiting after 10 minutes.
      if v_req.sent_at < now() - interval '10 minutes' then
        perform private.push_retry_or_fail(v_req.ids, 'no_response');
      end if;
      continue;
    end if;
    if coalesce(v_resp.timed_out, false) or v_resp.error_msg is not null
       or v_resp.status_code is null or v_resp.status_code = 429 or v_resp.status_code >= 500 then
      perform private.push_retry_or_fail(v_req.ids,
        coalesce('http_' || v_resp.status_code::text, left(v_resp.error_msg, 150), 'timeout'));
      continue;
    end if;
    begin
      v_json := v_resp.content::jsonb;
    exception when others then
      v_json := null;
    end;
    if v_resp.status_code <> 200 or v_json is null or jsonb_typeof(v_json -> 'data') <> 'array' then
      -- Rejected request (e.g. a validation error, or push security misconfigured): no retry.
      v_err := coalesce(v_json #>> '{errors,0,code}', 'http_' || v_resp.status_code::text);
      update private.push_outbox o
         set status = 'failed', error = left(v_err, 200), finished_at = now()
       where o.id = any (v_req.ids);
      v_n := v_n + coalesce(array_length(v_req.ids, 1), 0);
      continue;
    end if;
    for v_row in
      select o.id, o.token_id, o.batch_position from private.push_outbox o
      where o.id = any (v_req.ids)
    loop
      v_ticket := v_json -> 'data' -> v_row.batch_position;
      if v_ticket is null then
        update private.push_outbox o
           set status = 'failed', error = 'missing_ticket', finished_at = now()
         where o.id = v_row.id;
      elsif v_ticket ->> 'status' = 'ok' then
        update private.push_outbox o
           set status = 'sent', ticket_id = left(v_ticket ->> 'id', 100), error = null
         where o.id = v_row.id;
      else
        v_err := coalesce(v_ticket #>> '{details,error}', left(v_ticket ->> 'message', 150), 'unknown_error');
        update private.push_outbox o
           set status = 'failed', error = left(v_err, 200), finished_at = now()
         where o.id = v_row.id;
        if v_err = 'DeviceNotRegistered' then
          perform private.disable_push_token(v_row.token_id, 'DeviceNotRegistered');
        end if;
      end if;
      v_n := v_n + 1;
    end loop;
  end loop;
  return v_n;
end;
$$;
revoke all on function private.push_process_tickets() from public;

-- Step 2: read receipts (did Apple / Google accept it?), asked for 15+ minutes after sending.
create or replace function private.push_process_receipts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req record;
  v_resp record;
  v_json jsonb;
  v_row record;
  v_receipt jsonb;
  v_err text;
  v_n integer := 0;
  v_ids text[];
  v_request bigint;
begin
  -- Answers to earlier receipt requests.
  for v_req in
    select o.receipt_request_id as request_id, min(o.sent_at) as sent_at
    from private.push_outbox o
    where o.status = 'sent' and o.receipt_request_id is not null
    group by o.receipt_request_id
  loop
    execute 'select status_code, content from net._http_response where id = $1'
      into v_resp using v_req.request_id;
    if v_resp is null or v_resp.status_code is distinct from 200 then
      if v_resp is not null or v_req.sent_at < now() - interval '1 hour' then
        -- Ask again on a later run (receipts are kept by Expo for 24 hours).
        update private.push_outbox o set receipt_request_id = null
         where o.receipt_request_id = v_req.request_id and o.status = 'sent';
      end if;
      continue;
    end if;
    begin
      v_json := v_resp.content::jsonb -> 'data';
    exception when others then
      v_json := null;
    end;
    for v_row in
      select o.id, o.token_id, o.ticket_id from private.push_outbox o
      where o.receipt_request_id = v_req.request_id and o.status = 'sent'
    loop
      v_receipt := v_json -> v_row.ticket_id;
      if v_receipt is null then
        -- Not ready yet; after 24 hours Expo forgets it and it stays "sent".
        update private.push_outbox o
           set receipt_request_id = null,
               finished_at = case when o.sent_at < now() - interval '24 hours' then now() end
         where o.id = v_row.id;
        continue;
      end if;
      if v_receipt ->> 'status' = 'ok' then
        update private.push_outbox o
           set status = 'delivered', finished_at = now(), error = null
         where o.id = v_row.id;
      else
        v_err := coalesce(v_receipt #>> '{details,error}', left(v_receipt ->> 'message', 150), 'unknown_error');
        update private.push_outbox o
           set status = 'failed', error = left(v_err, 200), finished_at = now()
         where o.id = v_row.id;
        if v_err = 'DeviceNotRegistered' then
          perform private.disable_push_token(v_row.token_id, 'DeviceNotRegistered');
        end if;
      end if;
      v_n := v_n + 1;
    end loop;
  end loop;

  -- New receipt requests (up to 1000 ids each, Expo's limit).
  loop
    select array_agg(x.ticket_id) into v_ids from (
      select o.ticket_id from private.push_outbox o
      where o.status = 'sent' and o.receipt_request_id is null and o.finished_at is null
        and o.ticket_id is not null and o.sent_at < now() - interval '15 minutes'
      order by o.sent_at
      limit 1000) x;
    exit when v_ids is null;
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      into v_request
      using 'https://exp.host/--/api/v2/push/getReceipts', jsonb_build_object('ids', to_jsonb(v_ids)),
            private.expo_push_headers();
    update private.push_outbox o set receipt_request_id = v_request
     where o.status = 'sent' and o.ticket_id = any (v_ids);
  end loop;
  return v_n;
end;
$$;
revoke all on function private.push_process_receipts() from public;

-- Step 3: send what is due, 100 messages per request (Expo's limit), up to 1000 per run.
create or replace function private.push_send_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch bigint[];
  v_messages jsonb;
  v_request bigint;
  v_sent integer := 0;
begin
  -- Not worth sending any more.
  update private.push_outbox o
     set status = 'skipped', error = 'token_removed', finished_at = now()
   where o.status = 'pending' and o.token_id is null;
  update private.push_outbox o
     set status = 'skipped', finished_at = now(),
         error = case
           when t.disabled_at is not null then 'token_disabled'
           when n.read_at is not null then 'read_in_app'
           when o.created_at < now() - interval '24 hours' then 'expired'
           else 'push_turned_off' end
    from public.push_tokens t, public.notifications n
   where o.status = 'pending' and o.not_before <= now()
     and t.id = o.token_id and n.id = o.notification_id
     and (t.disabled_at is not null or t.user_id <> o.user_id or n.read_at is not null
          or o.created_at < now() - interval '24 hours'
          or not private.push_wanted(o.user_id, o.category));

  for i in 1..10 loop
    with due as (
      select o.id from private.push_outbox o
      where o.status = 'pending' and o.not_before <= now()
      order by o.not_before, o.id
      limit 100
      for update skip locked
    ), numbered as (
      select d.id, (row_number() over (order by d.id) - 1)::integer as pos from due d
    ), marked as (
      update private.push_outbox o
         set status = 'sending', batch_position = nb.pos, attempts = o.attempts + 1,
             sent_at = now(), error = null
        from numbered nb
       where o.id = nb.id
      returning o.id, nb.pos
    )
    select array_agg(m.id order by m.pos),
           jsonb_agg(jsonb_build_object(
             'to', t.token,
             'title', n.title,
             'body', private.push_body(n.category, n.body),
             'data', jsonb_strip_nulls(jsonb_build_object(
                       'route', n.data ->> 'route', 'notification_id', n.id)),
             'sound', 'default',
             'channelId', 'default',
             'ttl', case when n.category in ('event_reminders', 'attendance') then 3600 else 86400 end
           ) order by m.pos)
      into v_batch, v_messages
      from marked m
      join private.push_outbox o on o.id = m.id
      join public.push_tokens t on t.id = o.token_id
      join public.notifications n on n.id = o.notification_id;
    exit when v_batch is null;
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      into v_request
      using 'https://exp.host/--/api/v2/push/send', v_messages, private.expo_push_headers();
    update private.push_outbox o set request_id = v_request where o.id = any (v_batch);
    v_sent := v_sent + array_length(v_batch, 1);
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.push_send_due() from public;

create or replace function private.dispatch_push()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tickets integer;
  v_receipts integer;
  v_sent integer;
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    return jsonb_build_object('skipped', 'pg_net is not installed');
  end if;
  -- One dispatcher at a time.
  if not pg_try_advisory_xact_lock(hashtext('get-active-push-dispatch')) then
    return jsonb_build_object('skipped', 'another dispatch is running');
  end if;
  v_tickets := private.push_process_tickets();
  v_receipts := private.push_process_receipts();
  v_sent := private.push_send_due();
  -- Retention: delivery rows 30 days; dead devices 30 days; devices silent for 270 days.
  delete from private.push_outbox o where o.created_at < now() - interval '30 days';
  delete from public.push_tokens t
   where (t.disabled_at is not null and t.disabled_at < now() - interval '30 days')
      or t.last_registered_at < now() - interval '270 days';
  return jsonb_build_object('tickets', v_tickets, 'receipts', v_receipts, 'sent', v_sent);
end;
$$;
revoke all on function private.dispatch_push() from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron;
    perform cron.schedule('get-active-push-dispatch', '* * * * *', 'select private.dispatch_push()');
  else
    raise notice 'pg_cron / pg_net not available here; push dispatch is not scheduled';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Delivery totals for the university (no names, no devices, no message text)
-- -----------------------------------------------------------------------------
create or replace function public.admin_push_delivery_summary(p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni uuid := private.current_university_id();
  v_days integer := least(greatest(coalesce(p_days, 7), 1), 30);
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30));
begin
  if v_uni is null or not (private.has_permission('announcements.send', v_uni)
                           or private.has_permission('university.manage_settings', v_uni)) then
    raise exception 'You don''t have permission to see push delivery' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'days', v_days,
    'devices', jsonb_build_object(
      'ios', (select count(*) from public.push_tokens t join public.profiles p on p.id = t.user_id
              where p.university_id = v_uni and t.disabled_at is null and t.platform = 'ios'),
      'android', (select count(*) from public.push_tokens t join public.profiles p on p.id = t.user_id
                  where p.university_id = v_uni and t.disabled_at is null and t.platform = 'android')),
    'statuses', coalesce((
      select jsonb_object_agg(s.status, s.n) from (
        select o.status, count(*) as n from private.push_outbox o
        where o.university_id = v_uni and o.created_at >= v_since
        group by o.status) s), '{}'::jsonb),
    'errors', coalesce((
      select jsonb_agg(jsonb_build_object('error', e.error, 'count', e.n) order by e.n desc)
      from (
        select o.error, count(*) as n from private.push_outbox o
        where o.university_id = v_uni and o.created_at >= v_since and o.status = 'failed'
          and o.error is not null
        group by o.error order by count(*) desc limit 5) e), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_push_delivery_summary(integer) from public, anon;
grant execute on function public.admin_push_delivery_summary(integer) to authenticated;
