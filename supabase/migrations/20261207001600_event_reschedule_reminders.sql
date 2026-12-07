-- =============================================================================
-- 1600: Phase 4 follow-up — reminders after a reschedule.
--
-- 1500 skips an early reminder whose moment passed before the member RSVP'd
-- (no instant "starting soon" right after tapping I'm Going). That also skipped
-- it when the host moved the event closer after the member registered. The
-- database now records when the start time last changed (events.rescheduled_at,
-- set by a trigger; clients can't write it), and those members are reminded
-- for the new time. Found by scripts/e2e-dev-phase4.mjs on DEV.
-- =============================================================================

alter table public.events add column rescheduled_at timestamptz;

comment on column public.events.rescheduled_at is
  'When the start time last changed after creation. Set by the database.';

-- Runs after events_guard_write (triggers fire in name order).
create or replace function private.stamp_event_reschedule()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.rescheduled_at := null;
  elsif new.starts_at is distinct from old.starts_at then
    new.rescheduled_at := now();
  else
    new.rescheduled_at := old.rescheduled_at;
  end if;
  return new;
end;
$$;

revoke all on function private.stamp_event_reschedule() from public;

create trigger events_stamp_reschedule
  before insert or update on public.events
  for each row execute function private.stamp_event_reschedule();

-- Called every minute by pg_cron. Returns the number of notifications written.
--   * "is starting": always, from the start until 15 minutes in (if not ended).
--   * early reminders: each chosen time once its moment has passed, if the
--     member registered before that moment OR the host moved the start after
--     they registered. When several are due at once (e.g. after a reschedule)
--     only the closest one is sent; the others are recorded as skipped.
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
      and (er.created_at < e.starts_at - make_interval(mins => m)
           or e.rescheduled_at > er.created_at)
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
