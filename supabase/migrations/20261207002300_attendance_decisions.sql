-- =============================================================================
-- 2300: Phase 5 decisions (Jalen, Dec 7) — step 2 of 2.
--
--   1. Background check-in. check_in gains p_source ('app' | 'background'); the
--      record keeps which one was used. Verification is identical either way.
--   2. Alumni and Active Alum can check in (attendance.check_in) and see their
--      own history (attendance.view_own). They still only reach events they can
--      see: check_in applies private.event_audience_allows (school events only).
--   3. Default check-in radius 50 m; GPS accuracy must be 30 m or better.
--   4. Manual check-in for phones with no usable location: a *pending* record
--      (method = 'manual', status = 'pending') that a University Admin approves
--      or rejects. Hosts see it flagged; they can't approve it.
--   5. Only University Admins remove or review check-ins (unchanged for
--      revoke_attendance; same rule for the new review function).
--   7. Publishing an event now requires a street address and a description.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 2. Alumni / Active Alum may check in at events they can see.
-- -----------------------------------------------------------------------------
insert into public.role_permissions (role, permission)
select r.role::public.app_role, p.permission
from (values ('alumni'), ('active_alum')) r(role)
cross join (values ('attendance.check_in'), ('attendance.view_own')) p(permission)
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- 3. 50 m default; GPS must be accurate to 30 m. (Mirrors src/features/attendance/geo.ts.)
-- -----------------------------------------------------------------------------
alter table public.event_geofences alter column radius_m set default 50;

create or replace function private.attendance_limits()
returns table (max_accuracy_m integer, attempts_per_event_10min integer, attempts_per_user_hour integer)
language sql
immutable
set search_path = ''
as $$ select 30, 10, 30 $$;

-- Manual check-in limits: requests per member per day, and form tries per hour.
create or replace function private.manual_check_in_limits()
returns table (requests_per_user_day integer, tries_per_user_hour integer)
language sql
immutable
set search_path = ''
as $$ select 3, 10 $$;

revoke all on function private.manual_check_in_limits() from public;

-- -----------------------------------------------------------------------------
-- 4. Attendance records can now be manual and pending.
-- -----------------------------------------------------------------------------
alter table public.event_attendance
  drop constraint event_attendance_method_check;
alter table public.event_attendance
  add constraint event_attendance_method_check check (method in ('geofence', 'background', 'manual'));

alter table public.event_attendance
  alter column distance_m drop not null,
  alter column accuracy_m drop not null,
  alter column radius_m drop not null;

alter table public.event_attendance
  add column manual_full_name  text check (char_length(manual_full_name) between 3 and 100),
  add column manual_class_year smallint check (manual_class_year between 1950 and 2100),
  add column manual_reason     text check (manual_reason in
                                 ('location_off', 'permission_denied', 'no_gps_signal', 'unsupported_device')),
  add column reviewed_by       uuid references public.profiles (id) on delete set null,
  add column reviewed_at       timestamptz;

alter table public.event_attendance
  add constraint event_attendance_location_or_manual check (
    method = 'manual'
    or (distance_m is not null and accuracy_m is not null and radius_m is not null)),
  add constraint event_attendance_manual_details check (
    method <> 'manual'
    or (manual_full_name is not null and manual_class_year is not null and manual_reason is not null));

create index event_attendance_reviewed_by_idx on public.event_attendance (reviewed_by);
create index event_attendance_pending_idx on public.event_attendance (university_id, checked_in_at)
  where status = 'pending';

comment on column public.event_attendance.method is
  'geofence = tapped I''m Here in the app; background = automatic check-in on arrival; '
  'manual = member typed their details (unverified until a University Admin approves).';

-- The email a member typed stays out of the host-visible attendance row.
create table public.event_manual_check_ins (
  attendance_id uuid primary key references public.event_attendance (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  student_email text not null check (char_length(student_email) between 5 and 254),
  created_at    timestamptz not null default now()
);

create index event_manual_check_ins_user_idx on public.event_manual_check_ins (user_id);
create index event_manual_check_ins_university_idx on public.event_manual_check_ins (university_id);

alter table public.event_manual_check_ins enable row level security;

create policy "Members and University Admins read manual check-in details"
  on public.event_manual_check_ins for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_university_admin(university_id)));

revoke all on public.event_manual_check_ins from anon, authenticated;
grant select on public.event_manual_check_ins to authenticated;

-- -----------------------------------------------------------------------------
-- I'm Here (replaces the 1900 version): adds p_source, upgrades a pending manual
-- request when a verified location arrives, and keeps manual tries out of the
-- GPS attempt limits.
-- -----------------------------------------------------------------------------
drop function public.check_in(uuid, double precision, double precision, double precision, boolean);

create function public.check_in(
  p_event_id    uuid,
  p_latitude    double precision,
  p_longitude   double precision,
  p_accuracy_m  double precision,
  p_mocked      boolean default false,
  p_source      text default 'app'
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
  v_method text := case when p_source = 'background' then 'background' else 'geofence' end;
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
      where a.user_id = v_user and a.event_id = p_event_id and a.outcome not like 'manual\_%'
        and a.attempted_at > now() - interval '10 minutes') >= v_limits.attempts_per_event_10min
     or (select count(*) from private.check_in_attempts a
         where a.user_id = v_user and a.outcome not like 'manual\_%'
           and a.attempted_at > now() - interval '1 hour')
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
    when v_existing.id is not null and v_existing.status = 'revoked' then 'revoked'  -- an admin voided or rejected it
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

  if v_existing.id is not null then
    -- A pending manual request becomes a verified location check-in.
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

revoke all on function public.check_in(uuid, double precision, double precision, double precision, boolean, text) from public, anon;
grant execute on function public.check_in(uuid, double precision, double precision, double precision, boolean, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Manual check-in request. For members whose phone has no GPS or can't give a
-- location. It never verifies anyone: it creates a *pending* record that a
-- University Admin approves or rejects.
-- Outcomes: requested | already_checked_in | already_requested | revoked | not_found |
--   not_allowed | cancelled | not_registered | no_check_in_area | not_open_yet | ended |
--   invalid_reason | invalid_name | invalid_year | invalid_email | email_mismatch | rate_limited
-- -----------------------------------------------------------------------------
create or replace function public.manual_check_in(
  p_event_id      uuid,
  p_full_name     text,
  p_class_year    integer,
  p_student_email text,
  p_reason        text
)
returns table (outcome text, attendance_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_event public.events%rowtype;
  v_fence public.event_geofences%rowtype;
  v_profile public.profiles%rowtype;
  v_limits record;
  v_existing public.event_attendance%rowtype;
  v_name text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_email text := lower(btrim(coalesce(p_student_email, '')));
  v_account_email text;
  v_rule_type public.account_type;
  v_outcome text;
  v_id uuid;
  v_admin uuid;
begin
  if v_user is null then
    return query select 'not_allowed'::text, null::uuid;
    return;
  end if;

  select * into v_event from public.events e where e.id = p_event_id;
  if not found or not exists (
    select 1 from public.events e
    where e.id = p_event_id
      and e.university_id = private.current_university_id()
      and private.event_audience_allows(v_user, e.university_id, e.host_kind, e.created_by)
  ) then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  select * into v_profile from public.profiles p where p.id = v_user;
  select u.email into v_account_email from auth.users u where u.id = v_user;
  select * into v_limits from private.manual_check_in_limits();
  select * into v_existing from public.event_attendance ea
  where ea.event_id = p_event_id and ea.user_id = v_user;
  select * into v_fence from public.event_geofences g where g.event_id = p_event_id;

  -- Faculty and staff use their own address rule; everyone else a student address.
  v_rule_type := case when v_profile.account_type in ('faculty', 'staff')
                      then v_profile.account_type else 'student'::public.account_type end;

  v_outcome := case
    when (select count(*) from private.check_in_attempts a
          where a.user_id = v_user and a.outcome like 'manual\_%'
            and a.attempted_at > now() - interval '1 hour') >= v_limits.tries_per_user_hour then 'rate_limited'
    when (select count(*) from private.check_in_attempts a
          where a.user_id = v_user and a.outcome = 'manual_requested'
            and a.attempted_at > now() - interval '1 day') >= v_limits.requests_per_user_day then 'rate_limited'
    when v_existing.id is not null and v_existing.status = 'verified' then 'already_checked_in'
    when v_existing.id is not null and v_existing.status = 'pending' then 'already_requested'
    when v_existing.id is not null then 'revoked'
    when not private.has_permission('attendance.check_in', v_event.university_id) then 'not_allowed'
    when v_event.status = 'cancelled' then 'cancelled'
    when v_event.status <> 'published' then 'not_found'
    when not exists (select 1 from public.event_registrations er
                     where er.event_id = p_event_id and er.user_id = v_user) then 'not_registered'
    when v_fence.event_id is null then 'no_check_in_area'
    when now() < v_event.starts_at - make_interval(mins => v_fence.opens_minutes_before) then 'not_open_yet'
    when now() >= v_event.ends_at then 'ended'
    when p_reason is null or p_reason not in
         ('location_off', 'permission_denied', 'no_gps_signal', 'unsupported_device') then 'invalid_reason'
    when char_length(v_name) < 3 or char_length(v_name) > 100
         or v_name !~ '^[[:alpha:]][[:alpha:] .''’-]*$' or position(' ' in v_name) = 0 then 'invalid_name'
    when p_class_year is null or p_class_year < 1950
         or p_class_year > extract(year from now())::int + 8 then 'invalid_year'
    when char_length(v_email) > 254
         or not private.email_matches_rule(v_email, v_event.university_id, v_rule_type) then 'invalid_email'
    -- Accounts that signed up with a school address must use that same address.
    when v_profile.account_type in ('student', 'active_member', 'faculty', 'staff')
         and v_email <> lower(coalesce(v_account_email, '')) then 'email_mismatch'
    else 'requested'
  end;

  insert into private.check_in_attempts (event_id, user_id, outcome)
  values (p_event_id, v_user, 'manual_' || v_outcome);

  if v_outcome <> 'requested' then
    return query select v_outcome, v_existing.id;
    return;
  end if;

  insert into public.event_attendance
    (event_id, user_id, university_id, status, method, manual_full_name, manual_class_year, manual_reason)
  values (p_event_id, v_user, v_event.university_id, 'pending', 'manual', v_name, p_class_year, p_reason)
  on conflict (event_id, user_id) do nothing
  returning id into v_id;

  if v_id is null then
    return query select 'already_requested'::text, null::uuid;
    return;
  end if;

  insert into public.event_manual_check_ins (attendance_id, user_id, university_id, student_email)
  values (v_id, v_user, v_event.university_id, v_email);

  perform private.write_audit(v_event.university_id, 'attendance.manual_requested', 'event_attendance',
    v_id::text, jsonb_build_object('event_id', p_event_id, 'user_id', v_user, 'reason', p_reason));

  perform private.notify(v_user, 'attendance', 'Check-in sent for review: ' || v_event.title,
    'A University Admin will confirm it. It shows as pending until then.',
    jsonb_build_object('route', '/attendance'));
  for v_admin in
    select ua.user_id from public.university_admins ua
    where ua.university_id = v_event.university_id and ua.revoked_at is null
  loop
    perform private.notify(v_admin, 'account', 'Manual check-in to review',
      v_name || ' asked to be checked in to ' || v_event.title || ' without location.',
      jsonb_build_object('route', '/review-manual-check-ins'));
  end loop;

  return query select 'requested'::text, v_id;
end;
$$;

revoke all on function public.manual_check_in(uuid, text, integer, text, text) from public, anon;
grant execute on function public.manual_check_in(uuid, text, integer, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- University Admins approve or reject a manual check-in. Audited; member told.
-- Hosts and every other role are refused here by the same admin-only rule as
-- revoke_attendance.
-- -----------------------------------------------------------------------------
create or replace function public.review_manual_attendance(
  p_attendance_id uuid,
  p_approve       boolean,
  p_note          text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.event_attendance%rowtype;
  v_title text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v_row from public.event_attendance ea where ea.id = p_attendance_id;
  if not found or not private.is_university_admin(v_row.university_id) then
    raise exception 'Only University Admins can review a manual check-in' using errcode = '42501';
  end if;
  if v_row.method <> 'manual' or v_row.status <> 'pending' then
    raise exception 'This check-in isn''t waiting for review' using errcode = '22023';
  end if;
  if not coalesce(p_approve, false)
     and (v_note is null or char_length(v_note) < 3 or char_length(v_note) > 300) then
    raise exception 'Give a short reason (3–300 characters)' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 300 then
    raise exception 'Keep the note under 300 characters' using errcode = '22023';
  end if;

  if coalesce(p_approve, false) then
    update public.event_attendance
    set status = 'verified', reviewed_by = auth.uid(), reviewed_at = now()
    where id = p_attendance_id;
  else
    update public.event_attendance
    set status = 'revoked', revoked_at = now(), revoked_by = auth.uid(), revoke_reason = v_note,
        reviewed_by = auth.uid(), reviewed_at = now()
    where id = p_attendance_id;
  end if;

  perform private.write_audit(v_row.university_id,
    case when coalesce(p_approve, false) then 'attendance.manual_approved' else 'attendance.manual_rejected' end,
    'event_attendance', p_attendance_id::text,
    jsonb_build_object('event_id', v_row.event_id, 'user_id', v_row.user_id, 'note', v_note));

  select e.title into v_title from public.events e where e.id = v_row.event_id;
  perform private.notify(v_row.user_id,
    (case when coalesce(p_approve, false) then 'attendance' else 'account' end)::public.notification_category,
    case when coalesce(p_approve, false) then 'Check-in approved: ' else 'Check-in not approved: ' end
      || coalesce(v_title, 'event'),
    case when coalesce(p_approve, false) then 'A University Admin confirmed your attendance.'
         else 'A University Admin didn’t approve it: ' || v_note end,
    jsonb_build_object('route', '/attendance'));
end;
$$;

revoke all on function public.review_manual_attendance(uuid, boolean, text) from public, anon;
grant execute on function public.review_manual_attendance(uuid, boolean, text) to authenticated;

-- What a University Admin needs to decide: what was typed, the account it came
-- from, and the event. Only for universities where the caller is an admin.
create or replace function public.list_pending_manual_attendance()
returns table (
  attendance_id uuid, event_id uuid, event_title text, event_starts_at timestamptz,
  user_id uuid, display_name text, account_type public.account_type, account_email text,
  full_name text, class_year integer, student_email text, reason text, requested_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select ea.id, ea.event_id, e.title, e.starts_at, ea.user_id, p.display_name, p.account_type,
         u.email::text, ea.manual_full_name, ea.manual_class_year::integer, m.student_email,
         ea.manual_reason, ea.checked_in_at
  from public.event_attendance ea
  join public.events e on e.id = ea.event_id
  join public.profiles p on p.id = ea.user_id
  join auth.users u on u.id = ea.user_id
  left join public.event_manual_check_ins m on m.attendance_id = ea.id
  where ea.status = 'pending' and ea.method = 'manual'
    and private.is_university_admin(ea.university_id)
  order by ea.checked_in_at;
$$;

revoke all on function public.list_pending_manual_attendance() from public, anon;
grant execute on function public.list_pending_manual_attendance() to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Publishing an event needs a street address and a description, so people
--    always know where to go. Drafts can stay incomplete.
-- -----------------------------------------------------------------------------
create or replace function private.require_event_location()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published'
     and (tg_op = 'INSERT' or old.status <> 'published'
          or new.location_address is distinct from old.location_address
          or new.description is distinct from old.description) then
    if char_length(btrim(coalesce(new.location_address, ''))) < 5 then
      raise exception 'Add the event''s address so people know where to go' using errcode = '23514';
    end if;
    if char_length(btrim(coalesce(new.description, ''))) < 10 then
      raise exception 'Add a short description (at least 10 characters) that says what and where'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.require_event_location() from public;

create trigger events_require_location
  before insert or update on public.events
  for each row execute function private.require_event_location();
