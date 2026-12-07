-- =============================================================================
-- 1100: Phase 4 — Events (spec §19, §32 reminders/changes, §33 search, §44
--       rate limiting and secure uploads, §45/§46 university separation).
--
--   events               one row per event, always tied to a university
--   event_registrations  "Register" / "I'm Going": one row per member per event
--   event-images bucket  cover images at <university_id>/<event_id>/<file>
--
-- RBAC (permissions seeded in 0200):
--   events.view        see published events at your university
--   events.register    register / I'm Going
--   events.create      create events at your university
--   events.manage_own  edit, publish, cancel events you created
--   events.manage_any  University Admin: manage any event at the university
-- =============================================================================

create type public.event_status as enum ('draft', 'published', 'cancelled');

create table public.events (
  id                    uuid primary key default gen_random_uuid(),
  university_id         uuid not null references public.universities (id) on delete cascade,
  created_by            uuid references public.profiles (id) on delete cascade,
  host_name             text not null default '' check (char_length(host_name) <= 120),
  title                 text not null check (char_length(btrim(title)) between 3 and 120),
  description           text not null default '' check (char_length(description) <= 4000),
  category              text not null check (category in
                          ('sports', 'arts', 'culture', 'community', 'career', 'lifestyle', 'academics')),
  tags                  text[] not null default '{}' check (cardinality(tags) <= 5),
  starts_at             timestamptz not null,
  ends_at               timestamptz not null,
  location_name         text not null check (char_length(btrim(location_name)) between 2 and 120),
  location_address      text check (char_length(location_address) <= 200),
  image_path            text,
  capacity              integer check (capacity between 1 and 100000),
  registration_required boolean not null default false,
  status                public.event_status not null default 'draft',
  going_count           integer not null default 0 check (going_count >= 0),
  published_at          timestamptz,
  cancelled_at          timestamptz,
  cancellation_reason   text check (char_length(cancellation_reason) <= 300),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint events_ends_after_start check (ends_at > starts_at),
  constraint events_max_length check (ends_at - starts_at <= interval '14 days')
);

comment on table public.events is
  'Campus events (spec §19). going_count is maintained by triggers and gives popularity without exposing who is going.';

create index events_discovery_idx on public.events (university_id, status, starts_at);
create index events_popular_idx on public.events (university_id, going_count desc)
  where status = 'published';
create index events_created_by_idx on public.events (created_by);
create index events_tags_idx on public.events using gin (tags);

create trigger events_set_updated_at
  before update on public.events
  for each row execute function private.set_updated_at();

-- Organizer shown on an event: an Active Member's approved organization,
-- otherwise the creator's name. (Applications are private, hence DEFINER.)
create or replace function private.event_host_name(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
           case when p.account_type = 'active_member' then
             (select a.organization_name from public.active_member_applications a
              where a.applicant_id = p.id and a.status = 'approved'
              order by a.reviewed_at desc nulls last limit 1)
           end,
           p.display_name)
  from public.profiles p
  where p.id = p_user_id;
$$;

revoke all on function private.event_host_name(uuid) from public;
grant execute on function private.event_host_name(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Write rules for events. SECURITY INVOKER on purpose: privileged roles
-- (migrations, the internal trigger that maintains going_count) skip the
-- client rules, which only works if current_user is the real caller.
-- -----------------------------------------------------------------------------
create or replace function private.guard_event_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_recent integer;
  v_bad_tag text;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.going_count := 0;
    new.cancelled_at := null;
    new.cancellation_reason := null;
    if new.status = 'cancelled' then
      raise exception 'A new event can''t start out cancelled' using errcode = '23514';
    end if;
    -- §44 rate limiting.
    select count(*) into v_recent from public.events
    where created_by = auth.uid() and created_at > now() - interval '1 day';
    if v_recent >= 20 then
      raise exception 'You can create up to 20 events a day' using errcode = '54000';
    end if;
    new.host_name := coalesce(private.event_host_name(auth.uid()), '');
  else
    if new.created_by is distinct from old.created_by
       or new.university_id is distinct from old.university_id
       or new.going_count is distinct from old.going_count
       or new.host_name is distinct from old.host_name
       or new.created_at is distinct from old.created_at
       or new.published_at is distinct from old.published_at
       or new.cancelled_at is distinct from old.cancelled_at then
      raise exception 'That event field can''t be changed' using errcode = '42501';
    end if;
    if old.status = 'cancelled' then
      raise exception 'Cancelled events can''t be edited' using errcode = '23514';
    end if;
    if old.ends_at <= now() then
      raise exception 'This event has ended and can''t be edited' using errcode = '23514';
    end if;
    if old.status = 'published' and new.status = 'draft' then
      raise exception 'A published event can''t go back to draft. Cancel it instead.'
        using errcode = '23514';
    end if;
    if new.status = 'cancelled' then
      new.cancelled_at := now();
    else
      new.cancellation_reason := null;
    end if;
    if new.capacity is not null and new.capacity < old.going_count then
      raise exception 'Capacity can''t be lower than the % people already going', old.going_count
        using errcode = '23514';
    end if;
  end if;

  if new.status = 'published' and (tg_op = 'INSERT' or old.status = 'draft') then
    new.published_at := now();
  end if;

  -- Times must be in the future when an event is published or rescheduled.
  if new.status <> 'cancelled'
     and (tg_op = 'INSERT' or new.starts_at is distinct from old.starts_at
          or (old.status = 'draft' and new.status = 'published'))
     and new.starts_at < now() - interval '5 minutes' then
    raise exception 'The start time has to be in the future' using errcode = '23514';
  end if;

  new.title := btrim(new.title);
  new.location_name := btrim(new.location_name);
  new.location_address := nullif(btrim(coalesce(new.location_address, '')), '');

  select t into v_bad_tag from unnest(new.tags) t
  where not exists (select 1 from public.interests i where i.key = t) limit 1;
  if v_bad_tag is not null then
    raise exception 'Unknown event tag: %', v_bad_tag using errcode = '23514';
  end if;
  if cardinality(new.tags) <> (select count(distinct t) from unnest(new.tags) t) then
    raise exception 'Event tags must be different' using errcode = '23514';
  end if;

  if new.image_path is not null
     and new.image_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
    raise exception 'Event images must be uploaded to the event''s own folder' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger events_guard_write
  before insert or update on public.events
  for each row execute function private.guard_event_write();

-- Can the signed-in user manage this event?
create or replace function private.can_manage_event(p_created_by uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_created_by = auth.uid() and private.has_permission('events.manage_own', p_university_id))
      or private.has_permission('events.manage_any', p_university_id);
$$;

revoke all on function private.can_manage_event(uuid, uuid) from public;
grant execute on function private.can_manage_event(uuid, uuid) to authenticated;

-- Moderation trail when an admin acts on someone else's event.
create or replace function private.audit_event_moderation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.events := case when tg_op = 'DELETE' then old else new end;
begin
  if auth.uid() is null or v_row.created_by is not distinct from auth.uid() then
    return null;
  end if;
  if tg_op = 'DELETE' then
    perform private.write_audit(old.university_id, 'event.deleted', 'events', old.id::text,
      jsonb_build_object('title', old.title, 'created_by', old.created_by));
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    perform private.write_audit(new.university_id, 'event.cancelled', 'events', new.id::text,
      jsonb_build_object('title', new.title, 'created_by', new.created_by,
                         'reason', new.cancellation_reason));
  elsif to_jsonb(new) - 'updated_at' - 'going_count' is distinct from to_jsonb(old) - 'updated_at' - 'going_count' then
    perform private.write_audit(new.university_id, 'event.edited', 'events', new.id::text,
      jsonb_build_object('title', new.title, 'created_by', new.created_by));
  end if;
  return null;
end;
$$;

create trigger events_audit_moderation
  after update or delete on public.events
  for each row execute function private.audit_event_moderation();

alter table public.events enable row level security;
-- Signed-out visitors get nothing (defense in depth on top of RLS).
revoke all on public.events from anon;

create policy "Members see published events at their university"
  on public.events for select to authenticated
  using (
    (status <> 'draft' and (select private.has_permission('events.view', university_id)))
    or created_by = (select auth.uid())
    or (select private.has_permission('events.manage_any', university_id))
  );

create policy "Creators create events at their university"
  on public.events for insert to authenticated
  with check (
    university_id = (select private.current_university_id())
    and created_by = (select auth.uid())
    and (select private.has_permission('events.create', university_id))
  );

create policy "Creators and admins edit events"
  on public.events for update to authenticated
  using ((select private.can_manage_event(created_by, university_id)))
  with check ((select private.can_manage_event(created_by, university_id)));

-- Published events are cancelled (registrants are told), not deleted. Admins
-- may remove any event as moderation.
create policy "Creators delete drafts; admins delete any event"
  on public.events for delete to authenticated
  using (
    (status = 'draft' and (select private.can_manage_event(created_by, university_id)))
    or (select private.has_permission('events.manage_any', university_id))
  );

-- -----------------------------------------------------------------------------
-- Registrations ("Register" when required, otherwise "I'm Going").
-- -----------------------------------------------------------------------------
create table public.event_registrations (
  event_id          uuid not null references public.events (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  university_id     uuid not null references public.universities (id) on delete cascade,
  created_at        timestamptz not null default now(),
  reminder_sent_at  timestamptz,
  start_notified_at timestamptz,
  primary key (event_id, user_id)
);

create index event_registrations_user_idx on public.event_registrations (user_id, created_at desc);
create index event_registrations_university_idx on public.event_registrations (university_id);
create index event_registrations_reminders_idx on public.event_registrations (event_id)
  where start_notified_at is null;

-- Locks the event row so concurrent registrations can't overshoot capacity.
-- Only events the caller may see are returned.
create or replace function private.lock_event_for_registration(p_event_id uuid)
returns public.events
language sql
security definer
set search_path = ''
as $$
  select e.* from public.events e
  where e.id = p_event_id
    and e.status <> 'draft'
    and private.has_permission('events.view', e.university_id)
  for update;
$$;

revoke all on function private.lock_event_for_registration(uuid) from public;
grant execute on function private.lock_event_for_registration(uuid) to authenticated;

-- SECURITY INVOKER so the privileged-role bypass sees the real caller.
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
  if v_event.capacity is not null and v_event.going_count >= v_event.capacity then
    raise exception 'This event is full' using errcode = '23514';
  end if;
  if new.user_id is distinct from auth.uid() then
    raise exception 'You can only register yourself' using errcode = '42501';
  end if;
  new.university_id := v_event.university_id;
  new.created_at := now();
  new.reminder_sent_at := null;
  new.start_notified_at := null;
  return new;
end;
$$;

create trigger event_registrations_validate
  before insert on public.event_registrations
  for each row execute function private.validate_registration();

create or replace function private.guard_registration_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return old;
  end if;
  if exists (select 1 from public.events e where e.id = old.event_id and e.ends_at <= now()) then
    raise exception 'You can''t change your RSVP after the event ends' using errcode = '23514';
  end if;
  return old;
end;
$$;

create trigger event_registrations_guard_delete
  before delete on public.event_registrations
  for each row execute function private.guard_registration_delete();

create or replace function private.maintain_going_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.events set going_count = going_count + 1 where id = new.event_id;
  else
    update public.events set going_count = greatest(going_count - 1, 0) where id = old.event_id;
  end if;
  return null;
end;
$$;

create trigger event_registrations_count
  after insert or delete on public.event_registrations
  for each row execute function private.maintain_going_count();

alter table public.event_registrations enable row level security;
revoke all on public.event_registrations from anon;

create policy "Members see their own registrations; managers see their events'"
  on public.event_registrations for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.events e
      where e.id = event_id and (select private.can_manage_event(e.created_by, e.university_id))
    )
  );

create policy "Members register themselves"
  on public.event_registrations for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and university_id = (select private.current_university_id())
    and (select private.has_permission('events.register', university_id))
  );

create policy "Members cancel their own registration"
  on public.event_registrations for delete to authenticated
  using (user_id = (select auth.uid()));
-- No UPDATE policy: reminder bookkeeping is done by private functions only.

-- -----------------------------------------------------------------------------
-- Notifications: event changes (§32) and reminders / event start (§32).
-- -----------------------------------------------------------------------------
create or replace function private.format_event_time(p_at timestamptz, p_university_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select to_char(p_at at time zone coalesce(u.timezone, 'UTC'), 'FMDy, FMMon FMDD "at" FMHH12:MI AM')
  from public.universities u where u.id = p_university_id;
$$;

revoke all on function private.format_event_time(timestamptz, uuid) from public;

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

  if v_rescheduled and new.status = 'published' then
    update public.event_registrations
       set reminder_sent_at = null, start_notified_at = null
     where event_id = new.id;
  end if;

  for r in
    select er.user_id from public.event_registrations er
    where er.event_id = new.id and er.user_id is distinct from auth.uid()
  loop
    perform private.notify(r.user_id, 'event_changes', v_title, v_body,
      jsonb_build_object('route', '/events/' || new.id::text, 'event_id', new.id));
  end loop;
  return null;
end;
$$;

create trigger events_notify_change
  after update on public.events
  for each row execute function private.notify_event_change();

-- Called every 5 minutes by pg_cron (migration 1200). Sends one reminder in the
-- hour before an event starts and one "starting now" notification. Returns the
-- number of notifications attempted.
create or replace function private.send_event_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_sent integer := 0;
begin
  for r in
    select er.event_id, er.user_id, e.title, e.starts_at, e.location_name, e.university_id
    from public.event_registrations er
    join public.events e on e.id = er.event_id
    where e.status = 'published'
      and er.reminder_sent_at is null
      and e.starts_at > p_now
      and e.starts_at <= p_now + interval '60 minutes'
    for update of er skip locked
  loop
    perform private.notify(r.user_id, 'event_reminders', 'Starting soon: ' || r.title,
      'Starts ' || private.format_event_time(r.starts_at, r.university_id) || ' at ' || r.location_name || '.',
      jsonb_build_object('route', '/events/' || r.event_id::text, 'event_id', r.event_id));
    update public.event_registrations set reminder_sent_at = p_now
     where event_id = r.event_id and user_id = r.user_id;
    v_sent := v_sent + 1;
  end loop;

  for r in
    select er.event_id, er.user_id, e.title, e.location_name
    from public.event_registrations er
    join public.events e on e.id = er.event_id
    where e.status = 'published'
      and er.start_notified_at is null
      and e.starts_at <= p_now
      and e.starts_at > p_now - interval '15 minutes'
      and e.ends_at > p_now
    for update of er skip locked
  loop
    perform private.notify(r.user_id, 'event_reminders', r.title || ' is starting',
      'Happening now at ' || r.location_name || '.',
      jsonb_build_object('route', '/events/' || r.event_id::text, 'event_id', r.event_id));
    update public.event_registrations
       set start_notified_at = p_now, reminder_sent_at = coalesce(reminder_sent_at, p_now)
     where event_id = r.event_id and user_id = r.user_id;
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end;
$$;

revoke all on function private.send_event_reminders(timestamptz) from public;

-- -----------------------------------------------------------------------------
-- Discovery, search and recommendations. SECURITY INVOKER: RLS decides what the
-- caller can see; these only filter and sort.
-- -----------------------------------------------------------------------------
create or replace function private.like_pattern(p_query text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '%' || replace(replace(replace(left(btrim(p_query), 60), '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

revoke all on function private.like_pattern(text) from public;
grant execute on function private.like_pattern(text) to authenticated;

create or replace function public.search_events(
  p_query         text default null,
  p_category      text default null,
  p_starts_after  timestamptz default null,
  p_starts_before timestamptz default null,
  p_sort          text default 'soonest',
  p_limit         integer default 20,
  p_offset        integer default 0
)
returns setof public.events
language sql
stable
security invoker
set search_path = ''
as $$
  select e.*
  from public.events e
  where e.university_id = (select private.current_university_id())
    and e.status = 'published'
    and e.ends_at > now()
    and (p_category is null or e.category = p_category)
    and (p_starts_after is null or e.ends_at > p_starts_after)
    and (p_starts_before is null or e.starts_at < p_starts_before)
    and (char_length(btrim(coalesce(p_query, ''))) < 2
         or e.title ilike private.like_pattern(p_query)
         or e.description ilike private.like_pattern(p_query)
         or e.location_name ilike private.like_pattern(p_query)
         or e.host_name ilike private.like_pattern(p_query))
  order by
    case when p_sort = 'popular' then e.going_count end desc nulls last,
    e.starts_at, e.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.search_events(text, text, timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.search_events(text, text, timestamptz, timestamptz, text, integer, integer) to authenticated;

-- §18 personalization: interests (tags x2, category x1) plus event behavior
-- (categories of events you registered for before, x1). Excludes events you
-- already registered for. Empty when there's nothing to go on.
create or replace function public.recommended_events(p_limit integer default 10)
returns setof public.events
language sql
stable
security invoker
set search_path = ''
as $$
  with my_interests as (
    select pi.interest_key, i.category
    from public.profile_interests pi join public.interests i on i.key = pi.interest_key
    where pi.user_id = (select auth.uid())
  ),
  my_history as (
    select distinct e.category
    from public.event_registrations er join public.events e on e.id = er.event_id
    where er.user_id = (select auth.uid())
  ),
  scored as (
    select e.*,
           2 * (select count(*) from unnest(e.tags) t where t in (select interest_key from my_interests))
           + (case when e.category in (select category from my_interests) then 1 else 0 end)
           + (case when e.category in (select category from my_history) then 1 else 0 end) as score
    from public.events e
    where e.university_id = (select private.current_university_id())
      and e.status = 'published'
      and e.ends_at > now()
      and not exists (select 1 from public.event_registrations er
                      where er.event_id = e.id and er.user_id = (select auth.uid()))
  )
  select id, university_id, created_by, host_name, title, description, category, tags, starts_at,
         ends_at, location_name, location_address, image_path, capacity, registration_required,
         status, going_count, published_at, cancelled_at, cancellation_reason, created_at, updated_at
  from scored
  where score > 0
  order by score desc, starts_at, id
  limit least(greatest(coalesce(p_limit, 10), 1), 30);
$$;

revoke all on function public.recommended_events(integer) from public, anon;
grant execute on function public.recommended_events(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- Campus search (§33) now includes upcoming events.
-- -----------------------------------------------------------------------------
create or replace function public.search_campus(
  p_query text,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  kind        text,
  id          uuid,
  title       text,
  subtitle    text,
  avatar_path text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query      text := btrim(coalesce(p_query, ''));
  v_pattern    text;
  v_university uuid := private.current_university_id();
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('posts.view', v_university) then
    raise exception 'Search is available to verified members' using errcode = '42501';
  end if;
  if char_length(v_query) < 2 then
    return;
  end if;
  v_pattern := private.like_pattern(v_query);

  return query
  select r.kind, r.id, r.title, r.subtitle, r.avatar_path
  from (
    select 'event'::text as kind, e.id, e.title,
           private.format_event_time(e.starts_at, e.university_id) || ' · ' || e.location_name as subtitle,
           e.image_path as avatar_path, 0 as grp, e.starts_at as sort_time, e.title as sort_name
    from public.events e
    where e.university_id = v_university
      and e.status = 'published'
      and e.ends_at > now()
      and private.has_permission('events.view', v_university)
      and (e.title ilike v_pattern or e.location_name ilike v_pattern or e.host_name ilike v_pattern)
    union all
    select 'active_member'::text, p.id, p.display_name,
           coalesce(org.organization_name, 'Active Member'),
           p.avatar_path, 1, null::timestamptz, p.display_name
    from public.profiles p
    left join lateral (
      select a.organization_name
      from public.active_member_applications a
      where a.applicant_id = p.id and a.status = 'approved'
      order by a.reviewed_at desc nulls last
      limit 1
    ) org on true
    where p.account_type = 'active_member'
      and p.verification_status = 'verified'
      and p.university_id = v_university
      and (p.display_name ilike v_pattern
           or p.username::text ilike v_pattern
           or org.organization_name ilike v_pattern)
  ) r
  order by r.grp, r.sort_time nulls last, r.sort_name, r.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- -----------------------------------------------------------------------------
-- Event cover images: private bucket, <university_id>/<event_id>/<file>.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-images', 'event-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_manage_event_folder(p_university text, p_event text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id::text = p_event and e.university_id::text = p_university
      and private.can_manage_event(e.created_by, e.university_id)
  );
$$;

create or replace function private.can_view_event_folder(p_university text, p_event text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id::text = p_event and e.university_id::text = p_university
      and ((e.status <> 'draft' and private.has_permission('events.view', e.university_id))
           or private.can_manage_event(e.created_by, e.university_id))
  );
$$;

revoke all on function private.can_manage_event_folder(text, text) from public;
revoke all on function private.can_view_event_folder(text, text) from public;
grant execute on function private.can_manage_event_folder(text, text) to authenticated;
grant execute on function private.can_view_event_folder(text, text) to authenticated;

create policy "Event managers upload event images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'event-images'
    and array_length(storage.foldername(name), 1) = 2
    and (select private.can_manage_event_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Event managers replace event images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'event-images'
    and (select private.can_manage_event_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  )
  with check (
    bucket_id = 'event-images'
    and (select private.can_manage_event_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Event managers delete event images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'event-images'
    and (select private.can_manage_event_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Members see images of events they can see"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'event-images'
    and (select private.can_view_event_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

-- Trigger functions are not callable directly.
revoke all on function private.guard_event_write() from public;
revoke all on function private.audit_event_moderation() from public;
revoke all on function private.validate_registration() from public;
revoke all on function private.guard_registration_delete() from public;
revoke all on function private.maintain_going_count() from public;
revoke all on function private.notify_event_change() from public;
