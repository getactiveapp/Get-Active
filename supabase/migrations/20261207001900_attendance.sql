-- =============================================================================
-- 1900: Phase 5 — attendance (spec §20 I'm Going → I'm Here, §21 geofencing,
-- §22 attendance, §32 attendance notifications, §31/§56 attendance manipulation).
--
--   * public.event_geofences    one check-in area per event (centre + radius),
--                                set by the event's hosts. Visible to anyone who can
--                                see the event (it is the venue, not a person).
--   * public.event_attendance   one verified record per member per event. Stores the
--                                distance from the centre and the reported GPS
--                                accuracy, never the member's coordinates.
--   * public.check_in(...)      the only way to create attendance. The database
--                                decides: permission, I'm Going, check-in window,
--                                check-in area, GPS accuracy, mock-location flag
--                                and attempt limits. Every attempt is logged in
--                                private.check_in_attempts (no coordinates; kept
--                                30 days).
--   * public.revoke_attendance  University Admins can void a check-in (audited).
--   * private.send_check_in_open_notices  pg_cron, every minute: "I'm Here is open".
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Check-in areas
-- -----------------------------------------------------------------------------
create table public.event_geofences (
  event_id              uuid primary key references public.events (id) on delete cascade,
  university_id         uuid not null references public.universities (id) on delete cascade,
  latitude              double precision not null check (latitude between -90 and 90),
  longitude             double precision not null check (longitude between -180 and 180),
  radius_m              integer not null default 100 check (radius_m between 25 and 1000),
  opens_minutes_before  integer not null default 15 check (opens_minutes_before between 0 and 120),
  updated_by            uuid references public.profiles (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

comment on table public.event_geofences is
  'I''m Here check-in area for an event (spec §21): centre and radius in metres. Set by the event''s hosts.';

create index event_geofences_university_idx on public.event_geofences (university_id);
create index event_geofences_updated_by_idx on public.event_geofences (updated_by);

create trigger event_geofences_set_updated_at
  before update on public.event_geofences
  for each row execute function private.set_updated_at();

-- The server sets the university and who changed it; the event can't be swapped.
create or replace function private.prepare_event_geofence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_university uuid;
begin
  if tg_op = 'UPDATE' and new.event_id is distinct from old.event_id then
    raise exception 'A check-in area can''t be moved to another event' using errcode = '42501';
  end if;
  select e.university_id into v_university from public.events e where e.id = new.event_id;
  if v_university is null then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  new.university_id := v_university;
  new.updated_by := auth.uid();
  return new;
end;
$$;

revoke all on function private.prepare_event_geofence() from public;

create trigger event_geofences_prepare
  before insert or update on public.event_geofences
  for each row execute function private.prepare_event_geofence();

create or replace function private.audit_event_geofence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.write_audit(old.university_id, 'event.check_in_area_removed', 'event_geofences',
      old.event_id::text, '{}'::jsonb);
    return old;
  end if;
  perform private.write_audit(new.university_id,
    case when tg_op = 'INSERT' then 'event.check_in_area_set' else 'event.check_in_area_changed' end,
    'event_geofences', new.event_id::text,
    jsonb_build_object('radius_m', new.radius_m, 'opens_minutes_before', new.opens_minutes_before));
  return new;
end;
$$;

revoke all on function private.audit_event_geofence() from public;

create trigger event_geofences_audit
  after insert or update or delete on public.event_geofences
  for each row execute function private.audit_event_geofence();

alter table public.event_geofences enable row level security;

create policy "Members see check-in areas of events they can see"
  on public.event_geofences for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id));

create policy "Hosts set check-in areas"
  on public.event_geofences for insert to authenticated
  with check (exists (select 1 from public.events e
                      where e.id = event_id
                        and private.can_manage_event(e.created_by, e.university_id)));

create policy "Hosts change check-in areas"
  on public.event_geofences for update to authenticated
  using (exists (select 1 from public.events e
                 where e.id = event_id
                   and private.can_manage_event(e.created_by, e.university_id)))
  with check (exists (select 1 from public.events e
                      where e.id = event_id
                        and private.can_manage_event(e.created_by, e.university_id)));

create policy "Hosts remove check-in areas"
  on public.event_geofences for delete to authenticated
  using (exists (select 1 from public.events e
                 where e.id = event_id
                   and private.can_manage_event(e.created_by, e.university_id)));

revoke all on public.event_geofences from anon;
revoke all on public.event_geofences from authenticated;
grant select, delete on public.event_geofences to authenticated;
grant insert (event_id, latitude, longitude, radius_m, opens_minutes_before) on public.event_geofences to authenticated;
grant update (latitude, longitude, radius_m, opens_minutes_before) on public.event_geofences to authenticated;

-- -----------------------------------------------------------------------------
-- Attendance records
-- -----------------------------------------------------------------------------
create type public.attendance_status as enum ('verified', 'revoked');

create table public.event_attendance (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  university_id   uuid not null references public.universities (id) on delete cascade,
  checked_in_at   timestamptz not null default now(),
  status          public.attendance_status not null default 'verified',
  method          text not null default 'geofence' check (method in ('geofence')),
  -- Location verification, without coordinates: how far from the centre and how
  -- precise the phone said its fix was, plus the radius in force at the time.
  distance_m      integer not null check (distance_m >= 0),
  accuracy_m      integer not null check (accuracy_m >= 0),
  radius_m        integer not null check (radius_m > 0),
  revoked_at      timestamptz,
  revoked_by      uuid references public.profiles (id) on delete set null,
  revoke_reason   text check (char_length(revoke_reason) <= 300),
  unique (event_id, user_id),
  constraint event_attendance_revoked check ((status = 'revoked') = (revoked_at is not null))
);

comment on table public.event_attendance is
  'Verified I''m Here check-ins (spec §22). Written only by public.check_in; no coordinates are stored.';

create index event_attendance_user_idx on public.event_attendance (user_id, checked_in_at desc);
create index event_attendance_university_idx on public.event_attendance (university_id, checked_in_at desc);
create index event_attendance_revoked_by_idx on public.event_attendance (revoked_by);

alter table public.event_attendance enable row level security;

create policy "Members see their own attendance"
  on public.event_attendance for select to authenticated
  using (user_id = auth.uid() and private.has_permission('attendance.view_own', university_id));

create policy "Hosts see attendance for their events"
  on public.event_attendance for select to authenticated
  using (private.has_permission('attendance.view_own_events', university_id)
         and exists (select 1 from public.events e
                     where e.id = event_id and e.created_by = auth.uid()));

create policy "Authorized staff see university attendance"
  on public.event_attendance for select to authenticated
  using (private.has_permission('attendance.view_university', university_id));

revoke all on public.event_attendance from anon;
revoke all on public.event_attendance from authenticated;
grant select on public.event_attendance to authenticated;

-- -----------------------------------------------------------------------------
-- Attempt log (anti-abuse). Private; no coordinates.
-- -----------------------------------------------------------------------------
create table private.check_in_attempts (
  id            bigint generated always as identity primary key,
  event_id      uuid not null references public.events (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  attempted_at  timestamptz not null default now(),
  outcome       text not null,
  distance_m    integer,
  accuracy_m    integer
);

create index check_in_attempts_user_idx on private.check_in_attempts (user_id, attempted_at desc);
create index check_in_attempts_event_idx on private.check_in_attempts (event_id);
create index check_in_attempts_time_idx on private.check_in_attempts (attempted_at);

revoke all on private.check_in_attempts from public, anon, authenticated;

-- Great-circle distance in metres (haversine, mean Earth radius).
create or replace function private.distance_m(
  p_lat1 double precision, p_lon1 double precision,
  p_lat2 double precision, p_lon2 double precision
)
returns double precision
language sql
immutable
parallel safe
set search_path = ''
as $$
  select 2 * 6371008.8 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lon2 - p_lon1) / 2), 2)
  )));
$$;

revoke all on function private.distance_m(double precision, double precision, double precision, double precision) from public;

-- Limits (also documented in docs/ATTENDANCE.md and mirrored in the app).
create or replace function private.attendance_limits()
returns table (max_accuracy_m integer, attempts_per_event_10min integer, attempts_per_user_hour integer)
language sql
immutable
set search_path = ''
as $$ select 100, 10, 30 $$;

revoke all on function private.attendance_limits() from public;

-- -----------------------------------------------------------------------------
-- I'm Here
-- Returns an outcome instead of raising so the attempt log survives:
--   verified | already_checked_in | revoked | not_found | not_allowed | cancelled | not_registered |
--   no_check_in_area | not_open_yet | ended | invalid_location | mock_location |
--   low_accuracy | outside_area | rate_limited
-- -----------------------------------------------------------------------------
create or replace function public.check_in(
  p_event_id    uuid,
  p_latitude    double precision,
  p_longitude   double precision,
  p_accuracy_m  double precision,
  p_mocked      boolean default false
)
returns table (outcome text, distance_m integer, radius_m integer, checked_in_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_event public.events%rowtype;
  v_fence public.event_geofences%rowtype;
  v_limits record;
  v_outcome text;
  v_distance integer;
  v_accuracy integer;
  v_existing public.event_attendance%rowtype;
  v_at timestamptz;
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
      where a.user_id = v_user and a.event_id = p_event_id
        and a.attempted_at > now() - interval '10 minutes') >= v_limits.attempts_per_event_10min
     or (select count(*) from private.check_in_attempts a
         where a.user_id = v_user and a.attempted_at > now() - interval '1 hour')
        >= v_limits.attempts_per_user_hour then
    return query select 'rate_limited'::text, null::integer, null::integer, null::timestamptz;
    return;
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
    when v_existing.id is not null then 'revoked'  -- a University Admin voided it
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

  insert into private.check_in_attempts (event_id, user_id, outcome, distance_m, accuracy_m)
  values (p_event_id, v_user, v_outcome, v_distance, v_accuracy);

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

  insert into public.event_attendance (event_id, user_id, university_id, distance_m, accuracy_m, radius_m)
  values (p_event_id, v_user, v_event.university_id, v_distance, v_accuracy, v_fence.radius_m)
  on conflict (event_id, user_id) do nothing
  returning event_attendance.checked_in_at into v_at;

  if v_at is null then  -- a parallel tap won the race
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

revoke all on function public.check_in(uuid, double precision, double precision, double precision, boolean) from public, anon;
grant execute on function public.check_in(uuid, double precision, double precision, double precision, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Void a check-in (University Admins). Audited; the member is told.
-- -----------------------------------------------------------------------------
create or replace function public.revoke_attendance(p_attendance_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.event_attendance%rowtype;
  v_title text;
begin
  select * into v_row from public.event_attendance ea where ea.id = p_attendance_id;
  if not found or not private.is_university_admin(v_row.university_id) then
    raise exception 'Only University Admins can void a check-in' using errcode = '42501';
  end if;
  if v_row.status = 'revoked' then
    return;
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 or char_length(p_reason) > 300 then
    raise exception 'Give a short reason (3–300 characters)' using errcode = '22023';
  end if;
  update public.event_attendance
  set status = 'revoked', revoked_at = now(), revoked_by = auth.uid(), revoke_reason = btrim(p_reason)
  where id = p_attendance_id;
  perform private.write_audit(v_row.university_id, 'attendance.revoked', 'event_attendance',
    p_attendance_id::text, jsonb_build_object('event_id', v_row.event_id, 'user_id', v_row.user_id,
                                              'reason', btrim(p_reason)));
  select e.title into v_title from public.events e where e.id = v_row.event_id;
  perform private.notify(v_row.user_id, 'account', 'Check-in removed: ' || coalesce(v_title, 'event'),
    'A University Admin removed this check-in: ' || btrim(p_reason),
    jsonb_build_object('route', '/attendance'));
end;
$$;

revoke all on function public.revoke_attendance(uuid, text) from public, anon;
grant execute on function public.revoke_attendance(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- "I'm Here is open" notices + attempt-log retention. Called every minute.
-- -----------------------------------------------------------------------------
create table private.check_in_open_deliveries (
  event_id    uuid not null,
  user_id     uuid not null,
  starts_at   timestamptz not null,
  created_at  timestamptz not null default now(),
  primary key (event_id, user_id, starts_at),
  foreign key (event_id, user_id) references public.event_registrations (event_id, user_id) on delete cascade
);

revoke all on private.check_in_open_deliveries from public, anon, authenticated;

create or replace function private.send_check_in_open_notices(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_sent integer := 0;
  v_claimed integer;
begin
  for r in
    select er.event_id, er.user_id, e.title, e.location_name, e.starts_at
    from public.events e
    join public.event_geofences g on g.event_id = e.id
    join public.event_registrations er on er.event_id = e.id
    where e.status = 'published'
      and p_now >= e.starts_at - make_interval(mins => g.opens_minutes_before)
      and p_now < e.ends_at
      -- Only around the opening; nobody gets "it's open" hours into an event.
      and p_now < e.starts_at - make_interval(mins => g.opens_minutes_before) + interval '30 minutes'
      and private.event_audience_allows(er.user_id, e.university_id, e.host_kind, e.created_by)
      and exists (
        select 1 from private.user_roles(er.user_id, e.university_id) ur(role)
        join public.role_permissions rp on rp.role = ur.role
        where rp.permission = 'attendance.check_in'
        union all
        select 1 from public.user_permission_grants pg
        where pg.user_id = er.user_id and pg.university_id = e.university_id
          and pg.permission = 'attendance.check_in' and pg.revoked_at is null
          and (pg.expires_at is null or pg.expires_at > p_now)
      )
      and not exists (select 1 from public.event_attendance ea
                      where ea.event_id = e.id and ea.user_id = er.user_id)
      and not exists (select 1 from private.check_in_open_deliveries d
                      where d.event_id = e.id and d.user_id = er.user_id and d.starts_at = e.starts_at)
  loop
    insert into private.check_in_open_deliveries (event_id, user_id, starts_at)
    values (r.event_id, r.user_id, r.starts_at)
    on conflict do nothing;
    get diagnostics v_claimed = row_count;
    if v_claimed = 1 then
      perform private.notify(r.user_id, 'attendance', 'I’m Here is open: ' || r.title,
        'When you get to ' || r.location_name || ', open the event and tap I’m Here.',
        jsonb_build_object('route', '/events/' || r.event_id::text, 'event_id', r.event_id));
      v_sent := v_sent + 1;
    end if;
  end loop;

  -- Retention: attempt logs are kept 30 days.
  delete from private.check_in_attempts where attempted_at < p_now - interval '30 days';
  return v_sent;
end;
$$;

revoke all on function private.send_check_in_open_notices(timestamptz) from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'get-active-check-in-open';
    perform cron.schedule('get-active-check-in-open', '* * * * *',
      'select private.send_check_in_open_notices()');
  else
    raise notice 'pg_cron not available here; I''m Here notices are not scheduled';
  end if;
end;
$$;
