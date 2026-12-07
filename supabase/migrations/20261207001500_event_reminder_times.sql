-- =============================================================================
-- 1500: Phase 4 follow-up — members pick their own reminder times.
--
--   * event_reminder_preferences: which early reminders a member wants, any of
--     1 day, 1 hour and 15 minutes before (or none). No row = the default,
--     1 hour before.
--   * The "is starting" notification always goes out and can't be turned off,
--     so the event_reminders notification category is now always on (like
--     account). Early reminders are controlled only by the times above.
--   * private.event_reminder_deliveries: one row per (event, member, reminder,
--     start time) claimed BEFORE the notification is written, so overlapping
--     cron runs or retries can never send a duplicate. A reschedule gives new
--     keys, so reminders fire again for the new time.
--   * Reminders and change notifications follow the alumni audience rule (1400).
--   * pg_cron now runs every minute so a 15-minute reminder isn't up to 5
--     minutes late.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Member setting
-- -----------------------------------------------------------------------------
create table public.event_reminder_preferences (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  minutes_before integer[] not null default '{60}',
  updated_at     timestamptz not null default now(),
  constraint event_reminder_preferences_choices
    check (minutes_before <@ array[15, 60, 1440] and array_position(minutes_before, null) is null)
);

comment on table public.event_reminder_preferences is
  'Early event reminders a member wants (minutes before start: 15, 60, 1440). Empty = none. No row = 60. The at-start notification is always sent.';

-- Stores the choices sorted and without repeats.
create or replace function private.normalize_reminder_times()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.minutes_before := coalesce(
    (select array_agg(distinct m order by m desc) from unnest(new.minutes_before) m), '{}');
  return new;
end;
$$;

revoke all on function private.normalize_reminder_times() from public;

create trigger event_reminder_preferences_normalize
  before insert or update on public.event_reminder_preferences
  for each row execute function private.normalize_reminder_times();

create trigger event_reminder_preferences_set_updated_at
  before update on public.event_reminder_preferences
  for each row execute function private.set_updated_at();

alter table public.event_reminder_preferences enable row level security;
revoke all on public.event_reminder_preferences from anon;

create policy "Members manage their own reminder times"
  on public.event_reminder_preferences for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Effective times for a member (default 1 hour).
create or replace function private.reminder_minutes_for(p_user_id uuid)
returns integer[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select rp.minutes_before from public.event_reminder_preferences rp
                   where rp.user_id = p_user_id), '{60}');
$$;

revoke all on function private.reminder_minutes_for(uuid) from public;

-- -----------------------------------------------------------------------------
-- The event_reminders category is always on.
-- -----------------------------------------------------------------------------
delete from public.notification_preferences where category = 'event_reminders';
alter table public.notification_preferences
  drop constraint notification_preferences_account_always_on,
  add constraint notification_preferences_always_on
    check (category not in ('account', 'event_reminders') or in_app_enabled);

create or replace function private.notify(
  p_user_id uuid,
  p_category public.notification_category,
  p_title text,
  p_body text default '',
  p_data jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_category not in ('account', 'event_reminders') and exists (
    select 1 from public.notification_preferences np
    where np.user_id = p_user_id and np.category = p_category and not np.in_app_enabled
  ) then
    return;
  end if;
  insert into public.notifications (user_id, university_id, category, title, body, data)
  select p.id, p.university_id, p_category, left(p_title, 120), left(coalesce(p_body, ''), 500),
         coalesce(p_data, '{}'::jsonb)
  from public.profiles p
  where p.id = p_user_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Delivery ledger (replaces event_registrations.reminder_sent_at / start_notified_at)
-- -----------------------------------------------------------------------------
create table private.event_reminder_deliveries (
  event_id       uuid not null,
  user_id        uuid not null,
  minutes_before integer not null check (minutes_before >= 0),  -- 0 = "is starting"
  starts_at      timestamptz not null,                          -- the start time it was for
  sent           boolean not null default true,                 -- false = skipped (a closer reminder went instead)
  created_at     timestamptz not null default now(),
  primary key (event_id, user_id, minutes_before, starts_at),
  foreign key (event_id, user_id) references public.event_registrations (event_id, user_id) on delete cascade
);

revoke all on private.event_reminder_deliveries from public, anon, authenticated;

alter table public.event_registrations
  drop column reminder_sent_at,
  drop column start_notified_at;

create index events_published_start_idx on public.events (starts_at) where status = 'published';

-- Same as 1300 minus the dropped bookkeeping columns.
create or replace function private.validate_registration()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_event public.events;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  v_event := private.lock_event_for_registration(new.event_id);
  if v_event.id is null then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  if v_event.status <> 'published' then
    raise exception 'This event isn''t open for registration' using errcode = '23514';
  end if;
  if v_event.ends_at <= now() then
    raise exception 'This event has ended' using errcode = '23514';
  end if;
  if exists (select 1 from public.event_registrations er
             where er.event_id = new.event_id and er.user_id = new.user_id) then
    raise exception 'You’re already going to this event' using errcode = '23505';
  end if;
  if v_event.capacity is not null and v_event.going_count >= v_event.capacity then
    raise exception 'This event is full' using errcode = '23514';
  end if;
  if new.user_id is distinct from auth.uid() then
    raise exception 'You can only register yourself' using errcode = '42501';
  end if;
  new.university_id := v_event.university_id;
  new.created_at := now();
  return new;
end;
$$;

-- Change / cancellation notices: registrants who can still see the event.
create or replace function private.notify_event_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_title text;
  v_body text;
  v_rescheduled boolean := new.starts_at is distinct from old.starts_at
                           or new.ends_at is distinct from old.ends_at;
begin
  if old.status <> 'published' then
    return null;
  end if;
  if new.status = 'cancelled' then
    v_title := 'Event cancelled';
    v_body := new.title || ' on ' || private.format_event_time(new.starts_at, new.university_id)
              || ' was cancelled.' || coalesce(' ' || nullif(new.cancellation_reason, ''), '');
  elsif v_rescheduled
        or new.location_name is distinct from old.location_name
        or new.location_address is distinct from old.location_address then
    v_title := 'Event updated';
    v_body := new.title || ' is now ' || private.format_event_time(new.starts_at, new.university_id)
              || ' at ' || new.location_name || '.';
  else
    return null;
  end if;

  for r in
    select er.user_id from public.event_registrations er
    where er.event_id = new.id and er.user_id is distinct from auth.uid()
      and private.event_audience_allows(er.user_id, new.university_id, new.host_kind, new.created_by)
  loop
    perform private.notify(r.user_id, 'event_changes', v_title, v_body,
      jsonb_build_object('route', '/events/' || new.id::text, 'event_id', new.id));
  end loop;
  return null;
end;
$$;

-- Called every minute by pg_cron. Returns the number of notifications written.
--   * "is starting": always, from the start until 15 minutes in (if not ended).
--   * early reminders: each chosen time once its moment has passed, only if the
--     member registered before that moment. When several are due at once (e.g.
--     after a reschedule) only the closest one is sent; the others are recorded
--     as skipped.
create or replace function private.send_event_reminders(p_now timestamptz default now())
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
    join public.event_registrations er on er.event_id = e.id
    where e.status = 'published'
      and e.starts_at <= p_now
      and e.starts_at > p_now - interval '15 minutes'
      and e.ends_at > p_now
      and private.event_audience_allows(er.user_id, e.university_id, e.host_kind, e.created_by)
      and not exists (select 1 from private.event_reminder_deliveries d
                      where d.event_id = er.event_id and d.user_id = er.user_id
                        and d.minutes_before = 0 and d.starts_at = e.starts_at)
  loop
    insert into private.event_reminder_deliveries (event_id, user_id, minutes_before, starts_at)
    values (r.event_id, r.user_id, 0, r.starts_at)
    on conflict do nothing;
    get diagnostics v_claimed = row_count;
    if v_claimed = 1 then
      perform private.notify(r.user_id, 'event_reminders', r.title || ' is starting',
        'Happening now at ' || r.location_name || '.',
        jsonb_build_object('route', '/events/' || r.event_id::text, 'event_id', r.event_id));
      v_sent := v_sent + 1;
    end if;
  end loop;

  for r in
    select er.event_id, er.user_id, e.title, e.location_name, e.starts_at, e.university_id,
           array_agg(m order by m) as due
    from public.events e
    join public.event_registrations er on er.event_id = e.id
    cross join lateral unnest(private.reminder_minutes_for(er.user_id)) m
    where e.status = 'published'
      and e.starts_at > p_now
      and e.starts_at <= p_now + interval '1440 minutes'
      and e.starts_at - make_interval(mins => m) <= p_now
      and er.created_at < e.starts_at - make_interval(mins => m)
      and private.event_audience_allows(er.user_id, e.university_id, e.host_kind, e.created_by)
      and not exists (select 1 from private.event_reminder_deliveries d
                      where d.event_id = er.event_id and d.user_id = er.user_id
                        and d.minutes_before = m and d.starts_at = e.starts_at)
    group by er.event_id, er.user_id, e.title, e.location_name, e.starts_at, e.university_id
  loop
    -- Claim the closest reminder first; whoever claims it sends it.
    insert into private.event_reminder_deliveries (event_id, user_id, minutes_before, starts_at)
    values (r.event_id, r.user_id, r.due[1], r.starts_at)
    on conflict do nothing;
    get diagnostics v_claimed = row_count;
    if v_claimed = 1 then
      insert into private.event_reminder_deliveries (event_id, user_id, minutes_before, starts_at, sent)
      select r.event_id, r.user_id, m, r.starts_at, false from unnest(r.due[2:]) m
      on conflict do nothing;
      perform private.notify(r.user_id, 'event_reminders',
        case when r.due[1] <= 60 then 'Starting soon: ' else 'Coming up: ' end || r.title,
        'Starts ' || private.format_event_time(r.starts_at, r.university_id) || ' at ' || r.location_name || '.',
        jsonb_build_object('route', '/events/' || r.event_id::text, 'event_id', r.event_id));
      v_sent := v_sent + 1;
    end if;
  end loop;
  return v_sent;
end;
$$;

revoke all on function private.send_event_reminders(timestamptz) from public;

-- -----------------------------------------------------------------------------
-- Schedule (where pg_cron exists; see 1200).
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'get-active-event-reminders';
    perform cron.schedule('get-active-event-reminders', '* * * * *',
                          'select private.send_event_reminders()');
  else
    raise notice 'pg_cron not available here; event reminders are not scheduled';
  end if;
end;
$$;
