-- F-12: Optional rotating door code for event check-in.
-- Hosts, authorized organization managers, and Owners can require a short
-- time-based 6-digit rotating door code (45s window, accepting current or
-- immediately previous window) in addition to existing GPS + time rules.

-- 1. Opt-in flag on public.events (defaults false; existing events unchanged).
alter table public.events
  add column if not exists require_door_code boolean not null default false;

-- 2. Per-event secret in private schema (no client grants ever).
create table if not exists private.event_door_secrets (
  event_id    uuid primary key references public.events(id) on delete cascade,
  secret      bytea not null default extensions.gen_random_bytes(32),
  period_sec  smallint not null default 45 check (period_sec between 30 and 60),
  created_at  timestamptz not null default now(),
  rotated_at  timestamptz not null default now()
);

revoke all on table private.event_door_secrets from public, anon, authenticated;

-- Automatically provision a secret whenever an event enables require_door_code,
-- and audit-log host toggle changes.
create or replace function private.ensure_event_door_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.require_door_code then
    insert into private.event_door_secrets (event_id)
    values (new.id)
    on conflict (event_id) do nothing;
  end if;

  if tg_op = 'UPDATE' and old.require_door_code is distinct from new.require_door_code then
    perform private.write_audit(
      new.university_id,
      'event.door_code_toggled',
      'events',
      new.id::text,
      jsonb_build_object('require_door_code', new.require_door_code)
    );
  end if;

  return new;
end;
$$;

revoke all on function private.ensure_event_door_secret() from public, anon, authenticated;

drop trigger if exists ensure_event_door_secret on public.events;
create trigger ensure_event_door_secret
  after insert or update of require_door_code on public.events
  for each row execute function private.ensure_event_door_secret();

-- 3. RFC 6238-style 6-digit HMAC-SHA256 rotating code (private helper only).
create or replace function private.compute_door_code(p_secret bytea, p_step bigint)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  v_mac    bytea := extensions.hmac(int8send(p_step), p_secret, 'sha256');
  v_offset integer := get_byte(v_mac, octet_length(v_mac) - 1) & 15;
  v_bin    bigint := ((get_byte(v_mac, v_offset) & 127)::bigint << 24)
                  |  (get_byte(v_mac, v_offset + 1)::bigint << 16)
                  |  (get_byte(v_mac, v_offset + 2)::bigint << 8)
                  |   get_byte(v_mac, v_offset + 3)::bigint;
begin
  return lpad((v_bin % 1000000)::text, 6, '0');
end;
$$;

revoke all on function private.compute_door_code(bytea, bigint) from public, anon, authenticated;

-- 4. Host-only live code RPC (never exposes the underlying secret).
create or replace function public.get_event_door_code(p_event_id uuid)
returns table(
  code text,
  period_sec integer,
  expires_at timestamptz,
  seconds_remaining integer,
  server_now timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_event  public.events%rowtype;
  v_secret private.event_door_secrets%rowtype;
  v_now    timestamptz := clock_timestamp();
  v_epoch  bigint := floor(extract(epoch from v_now))::bigint;
  v_step   bigint;
  v_next   bigint;
begin
  if v_user is null then
    raise exception 'GA_FORBIDDEN: Sign in to view the door code.'
      using errcode = '42501';
  end if;

  select * into v_event from public.events e where e.id = p_event_id;
  if not found or not (
    private.can_manage_event(v_event.created_by, v_event.university_id)
    or (v_event.organization_id is not null and private.can_manage_org(v_event.organization_id))
  ) then
    raise exception 'GA_FORBIDDEN: Only hosts, authorized event managers, or Owners can view the door code.'
      using errcode = '42501';
  end if;

  if not v_event.require_door_code then
    raise exception 'GA_DOOR_CODE_OFF: Door code is not enabled for this event.'
      using errcode = '22023';
  end if;

  insert into private.event_door_secrets (event_id)
  values (p_event_id)
  on conflict (event_id) do nothing;

  select * into v_secret from private.event_door_secrets s where s.event_id = p_event_id;

  v_step := v_epoch / v_secret.period_sec;
  v_next := (v_step + 1) * v_secret.period_sec;

  return query select
    private.compute_door_code(v_secret.secret, v_step),
    v_secret.period_sec::integer,
    to_timestamp(v_next),
    greatest(1, (v_next - v_epoch)::integer),
    v_now;
end;
$$;

revoke all on function public.get_event_door_code(uuid) from public, anon;
grant execute on function public.get_event_door_code(uuid) to authenticated;

-- 5. Update public.check_in() to enforce optional rotating door code + brute-force rate limit + audit logging.
-- Drop the 6-arg overload first so PostgREST resolves a single canonical signature with optional p_door_code.
drop function if exists public.check_in(uuid, double precision, double precision, double precision, boolean, text);

create or replace function public.check_in(
  p_event_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_mocked boolean default false,
  p_source text default 'app'::text,
  p_door_code text default null
)
returns table(outcome text, distance_m integer, radius_m integer, checked_in_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user          uuid := auth.uid();
  v_event         public.events%rowtype;
  v_fence         public.event_geofences%rowtype;
  v_limits        record;
  v_outcome       text;
  v_distance      integer;
  v_accuracy      integer;
  v_existing      public.event_attendance%rowtype;
  v_method        text := case when p_source = 'background' then 'background' else 'geofence' end;
  v_at            timestamptz;
  v_secret        private.event_door_secrets%rowtype;
  v_clean_code    text;
  v_door_failures integer := 0;
  v_epoch         bigint;
  v_step          bigint;
  v_code_ok       boolean := false;
begin
  if v_user is null then
    return query select 'not_allowed'::text, null::integer, null::integer, null::timestamptz;
    return;
  end if;

  select * into v_event from public.events e where e.id = p_event_id;
  -- Same visibility as the events table (university, status, alumni rules).
  if not found or not exists (
    select 1 from public.events e
    where e.id = p_event_id
      and e.university_id = private.current_university_id()
      and private.event_audience_allows(v_user, e.university_id, e.host_kind, e.created_by)
  ) then
    return query select 'not_found'::text, null::integer, null::integer, null::timestamptz;
    return;
  end if;

  select * into v_limits from private.attendance_limits();

  -- Attempt limits come first so repeated tries can't probe the area.
  if (select count(*) from private.check_in_attempts a
      where a.user_id = v_user and a.event_id = p_event_id and a.outcome not like 'manual_%'
        and a.attempted_at > now() - interval '10 minutes') >= v_limits.attempts_per_event_10min
     or (select count(*) from private.check_in_attempts a
         where a.user_id = v_user and a.outcome not like 'manual_%'
           and a.attempted_at > now() - interval '1 hour')
        >= v_limits.attempts_per_user_hour then
    return query select 'rate_limited'::text, null::integer, null::integer, null::timestamptz;
    return;
  end if;

  -- Tighter per-user, per-event brute-force limit for rotating door codes (5 failed guesses / 10 min).
  if v_event.require_door_code then
    select count(*) into v_door_failures
    from private.check_in_attempts a
    where a.user_id = v_user
      and a.event_id = p_event_id
      and a.outcome = 'invalid_door_code'
      and a.attempted_at > now() - interval '10 minutes';

    if v_door_failures >= 5 then
      perform private.write_audit(
        v_event.university_id,
        'attendance.door_code_rate_limited',
        'events',
        p_event_id::text,
        jsonb_build_object('failures_10m', v_door_failures)
      );
      return query select 'door_code_rate_limited'::text, null::integer, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  select * into v_existing from public.event_attendance ea
  where ea.event_id = p_event_id and ea.user_id = v_user;
  select * into v_fence from public.event_geofences g where g.event_id = p_event_id;

  if p_latitude is not null and p_longitude is not null
     and p_latitude between -90 and 90 and p_longitude between -180 and 180 and v_fence.event_id is not null then
    v_distance := round(private.distance_m(v_fence.latitude, v_fence.longitude, p_latitude, p_longitude));
  end if;
  if p_accuracy_m is not null and p_accuracy_m >= 0 then
    v_accuracy := least(round(p_accuracy_m), 2147483647);
  end if;

  v_outcome := case
    when v_existing.id is not null and v_existing.status = 'verified' then 'already_checked_in'
    when v_existing.id is not null and v_existing.status = 'revoked' then 'revoked'
    when not private.has_permission('attendance.check_in', v_event.university_id) then 'not_allowed'
    when v_event.status = 'cancelled' then 'cancelled'
    when v_event.status <> 'published' then 'not_found'
    when not exists (select 1 from public.event_registrations er
                     where er.event_id = p_event_id and er.user_id = v_user) then 'not_registered'
    when v_fence.event_id is null then 'no_check_in_area'
    when now() < v_event.starts_at - make_interval(mins => v_fence.opens_minutes_before) then 'not_open_yet'
    when now() >= v_event.ends_at then 'ended'
    when v_distance is null or v_accuracy is null then 'invalid_location'
    when coalesce(p_mocked, false) then 'mock_location'
    when v_accuracy > v_limits.max_accuracy_m then 'low_accuracy'
    when v_distance > v_fence.radius_m then 'outside_area'
    else 'verified'
  end;

  -- Enforce rotating door code in addition to GPS and time rules when enabled on the event.
  if v_outcome = 'verified' and v_event.require_door_code then
    v_clean_code := nullif(regexp_replace(coalesce(p_door_code, ''), '\D', '', 'g'), '');
    if v_clean_code is null then
      v_outcome := 'door_code_required';
    elsif char_length(v_clean_code) <> 6 then
      v_outcome := 'invalid_door_code';
    else
      select * into v_secret from private.event_door_secrets s where s.event_id = p_event_id;
      if v_secret.event_id is null then
        v_outcome := 'invalid_door_code';
      else
        v_epoch := floor(extract(epoch from clock_timestamp()))::bigint;
        v_step  := v_epoch / v_secret.period_sec;
        v_code_ok := (v_clean_code = private.compute_door_code(v_secret.secret, v_step))
                  or (v_clean_code = private.compute_door_code(v_secret.secret, v_step - 1));
        if not v_code_ok then
          v_outcome := 'invalid_door_code';
        end if;
      end if;
    end if;
  end if;

  insert into private.check_in_attempts (event_id, user_id, outcome, distance_m, accuracy_m)
  values (p_event_id, v_user, v_outcome, v_distance, v_accuracy);

  if v_outcome = 'invalid_door_code' then
    perform private.write_audit(
      v_event.university_id,
      'attendance.door_code_failed',
      'events',
      p_event_id::text,
      jsonb_build_object('failures_10m', v_door_failures + 1)
    );
  end if;

  if v_outcome = 'already_checked_in' then
    return query select v_outcome, v_existing.distance_m, v_existing.radius_m, v_existing.checked_in_at;
    return;
  end if;
  if v_outcome <> 'verified' then
    return query select v_outcome,
      case when v_outcome in ('outside_area', 'low_accuracy', 'mock_location') then v_distance end,
      case when v_fence.event_id is not null then v_fence.radius_m end,
      null::timestamptz;
    return;
  end if;

  if v_existing.id is not null then
    update public.event_attendance ea
    set status = 'verified', method = v_method, checked_in_at = now(),
        distance_m = v_distance, accuracy_m = v_accuracy, radius_m = v_fence.radius_m
    where ea.id = v_existing.id and ea.status = 'pending'
    returning ea.checked_in_at into v_at;
  else
    insert into public.event_attendance (event_id, user_id, university_id, method, distance_m, accuracy_m, radius_m)
    values (p_event_id, v_user, v_event.university_id, v_method, v_distance, v_accuracy, v_fence.radius_m)
    on conflict (event_id, user_id) do nothing
    returning event_attendance.checked_in_at into v_at;
  end if;

  if v_at is null then
    select ea.checked_in_at into v_at from public.event_attendance ea
    where ea.event_id = p_event_id and ea.user_id = v_user;
    return query select 'already_checked_in'::text, v_distance, v_fence.radius_m, v_at;
    return;
  end if;

  perform private.notify(v_user, 'attendance', 'You’re checked in: ' || v_event.title,
    'Your attendance at ' || v_event.location_name || ' is confirmed.',
    jsonb_build_object('route', '/events/' || p_event_id::text, 'event_id', p_event_id));

  return query select 'verified'::text, v_distance, v_fence.radius_m, v_at;
end;
$$;

revoke all on function public.check_in(uuid, double precision, double precision, double precision, boolean, text, text) from public, anon;
grant execute on function public.check_in(uuid, double precision, double precision, double precision, boolean, text, text) to authenticated;
