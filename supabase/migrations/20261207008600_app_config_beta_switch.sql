-- =============================================================================
-- 8600: Remote app lock (off switch / maintenance screen) + minimum app version.
--
-- Built for the end of the spring beta (mid-April 2027; the sideloaded Android
-- APK never expires) and kept permanently after the July 2027 launch, left off,
-- so it can also serve as a maintenance screen and force updates for critical bugs.
--
--   * public.app_config        one row of remote settings the app reads at cold
--     start and whenever it returns to the foreground:
--       app_locked             generic off switch. When true, everyone except app
--                              owners sees the lock screen (beta ended, maintenance,
--                              or any other pause). Named app_locked rather than
--                              beta_ended because it outlives the beta, and rather
--                              than maintenance_mode because it also covers the
--                              planned beta end and other pauses.
--       gate_title / gate_message   lock screen text; NULL = built-in defaults
--                              ("Beta's over, see you at the July launch" and the
--                              beta thank-you message)
--       update_title / update_message  update screen text; NULL = defaults
--                              ("Please update Get Active")
--       min_ios_version / min_ios_build, min_android_version / min_android_build
--                              per-platform minimum; NULL = no minimum
--       ios_update_url / android_update_url   per-platform update links, editable
--     Anyone (anon or signed in) can read it. Only app owners can change it.
--   * public.get_app_config()  the config plus is_owner for the signed-in caller,
--     decided on the backend from public.app_owners (private.is_app_owner()).
--     Owners bypass both gates.
--   * Push: while app_locked is on, pushes are not queued for anyone except
--     owners (private.enqueue_push), and pending pushes for non-owners are
--     skipped before sending (private.push_send_due). In-app notifications are
--     still stored. Nothing signs anyone out and no data is deleted.
--
-- Seeded with app_locked = false and no minimums, so current builds keep working.
-- =============================================================================

create table public.app_config (
  id                  boolean primary key default true check (id),
  app_locked          boolean not null default false,
  gate_title          text check (gate_title is null or char_length(gate_title) between 1 and 120),
  gate_message        text check (gate_message is null or char_length(gate_message) <= 1000),
  update_title        text check (update_title is null or char_length(update_title) between 1 and 120),
  update_message      text check (update_message is null or char_length(update_message) <= 1000),
  min_ios_version     text check (min_ios_version is null or min_ios_version ~ '^[0-9]+(\.[0-9]+){0,3}$'),
  min_ios_build       integer check (min_ios_build is null or min_ios_build >= 0),
  min_android_version text check (min_android_version is null or min_android_version ~ '^[0-9]+(\.[0-9]+){0,3}$'),
  min_android_build   integer check (min_android_build is null or min_android_build >= 0),
  ios_update_url      text check (ios_update_url is null or ios_update_url ~ '^https://'),
  android_update_url  text check (android_update_url is null or android_update_url ~ '^https://'),
  updated_at          timestamptz not null default now(),
  updated_by          uuid references public.profiles (id) on delete set null
);

comment on table public.app_config is
  'Single-row remote app settings: app lock (off switch / maintenance screen) and per-platform minimum versions. '
  'Readable by everyone; writable only by app owners.';

insert into public.app_config (id) values (true);

alter table public.app_config enable row level security;

revoke all on public.app_config from public, anon, authenticated;
grant select on public.app_config to anon, authenticated;
grant update on public.app_config to authenticated;
grant all on public.app_config to service_role;

create policy app_config_read_all
  on public.app_config for select
  to anon, authenticated
  using (true);

create policy app_config_update_owners
  on public.app_config for update
  to authenticated
  using ((select private.is_app_owner()))
  with check ((select private.is_app_owner()));

create or replace function private.app_config_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.id := true;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), old.updated_by);
  return new;
end;
$$;

revoke all on function private.app_config_stamp() from public;

create trigger app_config_stamp
  before update on public.app_config
  for each row execute function private.app_config_stamp();

create or replace function private.app_locked()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.app_locked from public.app_config c where c.id), false);
$$;

revoke all on function private.app_locked() from public;

-- Signed-in callers only: signed-out clients read the table directly (they are
-- never owners), so no public SECURITY DEFINER function becomes anon-callable.
create or replace function public.get_app_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'app_locked', c.app_locked,
    'gate_title', c.gate_title,
    'gate_message', c.gate_message,
    'update_title', c.update_title,
    'update_message', c.update_message,
    'min_ios_version', c.min_ios_version,
    'min_ios_build', c.min_ios_build,
    'min_android_version', c.min_android_version,
    'min_android_build', c.min_android_build,
    'ios_update_url', c.ios_update_url,
    'android_update_url', c.android_update_url,
    'updated_at', c.updated_at,
    'is_owner', case when auth.uid() is null then false else private.is_app_owner() end
  )
  from public.app_config c
  where c.id;
$$;

revoke all on function public.get_app_config() from public;
grant execute on function public.get_app_config() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Push suppression (set-based)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.enqueue_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_quiet_end timestamptz;
  v_has_quiet boolean;
BEGIN
  -- App locked: pause pushes for everyone except app owners.
  IF private.app_locked() AND NOT private.is_app_owner_user(new.user_id) THEN
    RETURN NULL;
  END IF;
  IF NOT private.push_wanted(new.user_id, new.category) THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.push_tokens t
    WHERE t.user_id = new.user_id AND t.disabled_at IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  SELECT s.quiet_hours_enabled INTO v_has_quiet
  FROM public.notification_settings s
  WHERE s.user_id = new.user_id;

  IF coalesce(v_has_quiet, false) THEN
    v_quiet_end := private.quiet_hours_end(new.user_id, now());
  ELSE
    v_quiet_end := NULL;
  END IF;

  INSERT INTO private.push_outbox (
    notification_id, user_id, university_id, token_id, category,
    status, not_before, error, finished_at
  )
  SELECT
    new.id, new.user_id, new.university_id, t.id, new.category,
    CASE WHEN v_quiet_end IS NOT NULL AND new.category IN ('event_reminders', 'attendance')
         THEN 'skipped' ELSE 'pending' END,
    coalesce(v_quiet_end, now()),
    CASE WHEN v_quiet_end IS NOT NULL AND new.category IN ('event_reminders', 'attendance')
         THEN 'quiet_hours' END,
    CASE WHEN v_quiet_end IS NOT NULL AND new.category IN ('event_reminders', 'attendance')
         THEN now() END
  FROM public.push_tokens t
  WHERE t.user_id = new.user_id AND t.disabled_at IS NULL
  ON CONFLICT (notification_id, token_id) DO NOTHING;
  RETURN NULL;
END;
$function$;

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

  -- App locked: pushes queued before the switch was flipped are not sent to non-owners.
  if private.app_locked() then
    update private.push_outbox o
       set status = 'skipped', error = 'app_locked', finished_at = now()
     where o.status = 'pending'
       and not private.is_app_owner_user(o.user_id);
  end if;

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

  -- Up to 50 batches x 100 pushes = 5,000 pushes/min, prioritizing time-sensitive reminders first.
  for i in 1..50 loop
    with due as (
      select o.id, o.user_id
      from private.push_outbox o
      where o.status = 'pending' and o.not_before <= now()
      order by
        case when o.category in ('event_reminders', 'attendance') then 0 else 1 end,
        o.not_before,
        o.id
      limit 100
      for update skip locked
    ), numbered as (
      select d.id, d.user_id, (row_number() over (order by d.id) - 1)::integer as pos
      from due d
    ), marked as (
      update private.push_outbox o
         set status = 'sending', batch_position = nb.pos, attempts = o.attempts + 1,
             sent_at = now(), error = null
        from numbered nb
       where o.id = nb.id
      returning o.id, o.user_id, nb.pos
    ), unread_counts as (
      select un.user_id, count(*)::integer as badge
      from public.notifications un
      where un.user_id in (select distinct m.user_id from marked m)
        and un.read_at is null
      group by un.user_id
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
             'badge', coalesce(uc.badge, 0),
             'ttl', case when n.category in ('event_reminders', 'attendance') then 3600 else 86400 end
           ) order by m.pos)
      into v_batch, v_messages
      from marked m
      join private.push_outbox o on o.id = m.id
      join public.push_tokens t on t.id = o.token_id
      join public.notifications n on n.id = o.notification_id
      left join unread_counts uc on uc.user_id = o.user_id;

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
