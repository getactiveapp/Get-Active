-- =============================================================================
-- 3200: Phase 7 redesign — Next Door becomes "events at neighboring
-- universities" (Jalen's prototype, 2026-12-08).
--
--   * universities get campus coordinates and a Next Door radius.
--   * nearby_universities: the neighboring schools a university shows in Next
--     Door, managed by its University Admins (university.manage_settings).
--     A neighbor can be linked to another Get Active university.
--   * Two real event sources, never invented:
--       1. Events at a linked Get Active university that their host chose to
--          share with nearby campuses (events.share_with_nearby, off by
--          default), when the two campuses are within the radius.
--       2. External listings a University Admin posts for a neighbor that
--          isn't on Get Active yet, with a link to the source.
--   * event_likes: like a Next Door event (one per member, counts only).
--   * Who sees Next Door: members with community.next_door (Students, Active
--     Members, Faculty, Staff, admins). Alumni and Active Alum don't.
--   * The 3000 Next Door post topic is retired: those posts become regular
--     posts in the campus feed and the column, enum and feed scope go away.
-- Every rule is enforced here (RLS, guard triggers and checked RPCs).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Campus coordinates
-- -----------------------------------------------------------------------------
alter table public.universities
  add column latitude  numeric(9, 6) check (latitude between -90 and 90),
  add column longitude numeric(9, 6) check (longitude between -180 and 180),
  add column next_door_radius_miles integer not null default 60
    check (next_door_radius_miles between 1 and 300),
  add constraint universities_coordinates_together
    check ((latitude is null) = (longitude is null));

comment on column public.universities.next_door_radius_miles is
  'Shared events from another Get Active university show in Next Door only when its campus is within this distance.';

-- Great-circle distance in miles (haversine).
create or replace function private.distance_miles(
  p_lat1 numeric, p_lon1 numeric, p_lat2 numeric, p_lon2 numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_lat1 is null or p_lon1 is null or p_lat2 is null or p_lon2 is null then null
    else round((2 * 3958.8 * asin(least(1, sqrt(
      power(sin(radians((p_lat2 - p_lat1)::double precision) / 2), 2)
      + cos(radians(p_lat1::double precision)) * cos(radians(p_lat2::double precision))
        * power(sin(radians((p_lon2 - p_lon1)::double precision) / 2), 2)))))::numeric, 1)
  end;
$$;
revoke all on function private.distance_miles(numeric, numeric, numeric, numeric) from public;
grant execute on function private.distance_miles(numeric, numeric, numeric, numeric) to authenticated;

-- -----------------------------------------------------------------------------
-- Nearby universities
-- -----------------------------------------------------------------------------
create table public.nearby_universities (
  id                   uuid primary key default gen_random_uuid(),
  university_id        uuid not null references public.universities (id) on delete cascade,
  name                 text not null check (char_length(btrim(name)) between 2 and 120),
  city                 text check (char_length(city) <= 80),
  state                text check (char_length(state) <= 40),
  latitude             numeric(9, 6) not null check (latitude between -90 and 90),
  longitude            numeric(9, 6) not null check (longitude between -180 and 180),
  website_url          text check (website_url ~ '^https://[^\s]+$' and char_length(website_url) <= 300),
  linked_university_id uuid references public.universities (id) on delete set null,
  created_by           uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint nearby_universities_not_self check (linked_university_id is distinct from university_id)
);
create unique index nearby_universities_name_key
  on public.nearby_universities (university_id, lower(btrim(name)));
create unique index nearby_universities_linked_key
  on public.nearby_universities (university_id, linked_university_id)
  where linked_university_id is not null;
create index nearby_universities_linked_idx on public.nearby_universities (linked_university_id);
create index nearby_universities_created_by_idx on public.nearby_universities (created_by);

comment on table public.nearby_universities is
  'Neighboring schools shown in a university''s Next Door (managed by its University Admins).';

create trigger nearby_universities_set_updated_at
  before update on public.nearby_universities
  for each row execute function private.set_updated_at();

create or replace function private.guard_nearby_university()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(new.name);
  new.city := nullif(btrim(new.city), '');
  new.state := nullif(btrim(new.state), '');
  new.website_url := nullif(btrim(new.website_url), '');
  if current_user in ('postgres', 'service_role', 'supabase_admin') and auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    if new.university_id is distinct from old.university_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'That field can''t be changed' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger nearby_universities_guard
  before insert or update on public.nearby_universities
  for each row execute function private.guard_nearby_university();

alter table public.nearby_universities enable row level security;
revoke all on public.nearby_universities from anon;
create policy "Next Door members and admins see nearby universities"
  on public.nearby_universities for select to authenticated
  using ((select private.has_permission('community.next_door', university_id))
         or (select private.has_permission('university.manage_settings', university_id)));
create policy "University Admins add nearby universities"
  on public.nearby_universities for insert to authenticated
  with check ((select private.has_permission('university.manage_settings', university_id)));
create policy "University Admins edit nearby universities"
  on public.nearby_universities for update to authenticated
  using ((select private.has_permission('university.manage_settings', university_id)))
  with check ((select private.has_permission('university.manage_settings', university_id)));
create policy "University Admins remove nearby universities"
  on public.nearby_universities for delete to authenticated
  using ((select private.has_permission('university.manage_settings', university_id)));

-- -----------------------------------------------------------------------------
-- Source 1: Get Active events shared with nearby campuses
-- -----------------------------------------------------------------------------
alter table public.events
  add column share_with_nearby boolean not null default false;
comment on column public.events.share_with_nearby is
  'Host''s choice (off by default): show this event in Next Door at nearby Get Active universities.';
create index events_shared_nearby_idx on public.events (university_id, starts_at)
  where share_with_nearby and status = 'published';

-- Is this shared event visible in the viewer's Next Door?
create or replace function private.can_view_shared_nearby_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.events e
    join public.nearby_universities n on n.linked_university_id = e.university_id
    join public.universities home on home.id = n.university_id
    join public.universities theirs on theirs.id = e.university_id
    where e.id = p_event_id
      and e.share_with_nearby and e.status = 'published' and e.ends_at > now()
      and theirs.is_active
      and n.university_id = private.current_university_id()
      and private.has_permission('community.next_door', n.university_id)
      and private.distance_miles(home.latitude, home.longitude, theirs.latitude, theirs.longitude)
            <= home.next_door_radius_miles
  );
$$;
revoke all on function private.can_view_shared_nearby_event(uuid) from public;
grant execute on function private.can_view_shared_nearby_event(uuid) to authenticated;

-- Event images: neighbors who can see a shared event can load its image.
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
      and ((e.status <> 'draft' and private.has_permission('events.view', e.university_id)
            and (e.host_kind = 'university' or private.viewer_sees_member_events()))
           or private.can_manage_event(e.created_by, e.university_id)
           or (e.organization_id is not null and private.can_manage_org(e.organization_id))
           or private.can_view_shared_nearby_event(e.id))
  );
$$;

-- -----------------------------------------------------------------------------
-- Source 2: external listings for neighbors not on Get Active yet
-- -----------------------------------------------------------------------------
create table public.external_events (
  id                   uuid primary key default gen_random_uuid(),
  university_id        uuid not null references public.universities (id) on delete cascade,
  nearby_university_id uuid not null references public.nearby_universities (id) on delete cascade,
  title                text not null check (char_length(btrim(title)) between 3 and 120),
  description          text not null default '' check (char_length(description) <= 2000),
  host_name            text not null default '' check (char_length(host_name) <= 120),
  starts_at            timestamptz not null,
  ends_at              timestamptz not null,
  location_name        text not null check (char_length(btrim(location_name)) between 2 and 120),
  location_address     text check (char_length(location_address) <= 200),
  tags                 text[] not null default '{}' check (cardinality(tags) <= 5),
  source_url           text not null check (source_url ~ '^https://[^\s]+$' and char_length(source_url) <= 500),
  cancelled_at         timestamptz,
  created_by           uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint external_events_ends_after_start check (ends_at > starts_at),
  constraint external_events_max_length check (ends_at - starts_at <= interval '14 days')
);
create index external_events_nearby_idx on public.external_events (nearby_university_id, starts_at);
create index external_events_university_idx on public.external_events (university_id, starts_at);
create index external_events_created_by_idx on public.external_events (created_by);

comment on table public.external_events is
  'Events at a neighboring school that isn''t on Get Active yet, posted by a University Admin with a link to the source.';

create trigger external_events_set_updated_at
  before update on public.external_events
  for each row execute function private.set_updated_at();

create or replace function private.guard_external_event()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tag text;
begin
  new.title := btrim(new.title);
  new.description := btrim(new.description);
  new.host_name := btrim(new.host_name);
  new.location_name := btrim(new.location_name);
  new.location_address := nullif(btrim(new.location_address), '');
  new.source_url := btrim(new.source_url);
  select coalesce(array_agg(distinct btrim(t)), '{}') into new.tags
  from unnest(new.tags) t where btrim(t) <> '';
  foreach v_tag in array new.tags loop
    if char_length(v_tag) > 30 then
      raise exception 'Tags can be up to 30 characters' using errcode = '23514';
    end if;
  end loop;
  if not exists (select 1 from public.nearby_universities n
                 where n.id = new.nearby_university_id and n.university_id = new.university_id) then
    raise exception 'Pick one of your university''s nearby schools' using errcode = '23514';
  end if;
  if current_user in ('postgres', 'service_role', 'supabase_admin') and auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
    new.cancelled_at := null;
    if new.starts_at <= now() then
      raise exception 'The start time has to be in the future' using errcode = '23514';
    end if;
  else
    if new.university_id is distinct from old.university_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'That field can''t be changed' using errcode = '42501';
    end if;
    if old.cancelled_at is not null and new.cancelled_at is null then
      raise exception 'A cancelled listing can''t be restored' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger external_events_guard
  before insert or update on public.external_events
  for each row execute function private.guard_external_event();

alter table public.external_events enable row level security;
revoke all on public.external_events from anon;
create policy "Next Door members see external listings; admins manage them"
  on public.external_events for select to authenticated
  using (((select private.has_permission('community.next_door', university_id)) and cancelled_at is null)
         or (select private.has_permission('university.manage_settings', university_id)));
create policy "University Admins post external listings"
  on public.external_events for insert to authenticated
  with check ((select private.has_permission('university.manage_settings', university_id)));
create policy "University Admins edit external listings"
  on public.external_events for update to authenticated
  using ((select private.has_permission('university.manage_settings', university_id)))
  with check ((select private.has_permission('university.manage_settings', university_id)));
create policy "University Admins remove external listings"
  on public.external_events for delete to authenticated
  using ((select private.has_permission('university.manage_settings', university_id)));

create or replace function private.can_view_external_event(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.external_events x
    where x.id = p_id and x.cancelled_at is null and x.ends_at > now()
      and x.university_id = private.current_university_id()
      and private.has_permission('community.next_door', x.university_id)
  );
$$;
revoke all on function private.can_view_external_event(uuid) from public;
grant execute on function private.can_view_external_event(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Likes on Next Door events (like post_likes: one per member, counts only)
-- -----------------------------------------------------------------------------
create table public.event_likes (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  event_id          uuid references public.events (id) on delete cascade,
  external_event_id uuid references public.external_events (id) on delete cascade,
  created_at        timestamptz not null default now(),
  constraint event_likes_one_target check ((event_id is null) <> (external_event_id is null))
);
create unique index event_likes_event_key on public.event_likes (user_id, event_id) where event_id is not null;
create unique index event_likes_external_key on public.event_likes (user_id, external_event_id)
  where external_event_id is not null;
create index event_likes_event_idx on public.event_likes (event_id);
create index event_likes_external_idx on public.event_likes (external_event_id);
create index event_likes_user_recent_idx on public.event_likes (user_id, created_at desc);

create or replace function private.guard_event_like()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') and auth.uid() is null then
    return new;
  end if;
  new.user_id := auth.uid();
  new.created_at := now();
  if (select count(*) from public.event_likes
      where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 120 then
    raise exception 'You''re liking events too fast. Try again later.' using errcode = '54000';
  end if;
  return new;
end;
$$;
create trigger event_likes_guard
  before insert on public.event_likes
  for each row execute function private.guard_event_like();

alter table public.event_likes enable row level security;
revoke all on public.event_likes from anon;
revoke update on public.event_likes from authenticated;
create policy "Members see their own event likes"
  on public.event_likes for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members like Next Door events they can see"
  on public.event_likes for insert to authenticated
  with check (user_id = (select auth.uid())
              and (select private.has_permission('posts.interact', private.current_university_id()))
              and ((event_id is not null and private.can_view_shared_nearby_event(event_id))
                   or (external_event_id is not null and private.can_view_external_event(external_event_id))));
create policy "Members remove their own event likes"
  on public.event_likes for delete to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Read API
-- -----------------------------------------------------------------------------
-- Rows for one neighbor (or one event) the viewer may see. Internal.
create or replace function private.next_door_event_rows(p_nearby_id uuid, p_kind text, p_event_id uuid)
returns table (
  kind                 text,
  id                   uuid,
  nearby_university_id uuid,
  university_name      text,
  title                text,
  description          text,
  host_name            text,
  starts_at            timestamptz,
  ends_at              timestamptz,
  time_zone            text,
  location_name        text,
  location_address     text,
  image_path           text,
  tags                 text[],
  going_count          integer,
  like_count           integer,
  liked                boolean,
  source_url           text
)
language sql
stable
security definer
set search_path = ''
as $$
  with home as (
    select u.* from public.universities u where u.id = private.current_university_id()
  )
  select 'shared'::text, e.id, n.id, n.name, e.title, e.description, e.host_name, e.starts_at, e.ends_at,
         theirs.timezone, e.location_name, e.location_address, e.image_path,
         coalesce((select array_agg(i.label order by i.sort_order) from public.interests i
                   where i.key = any (e.tags)), '{}'),
         e.going_count,
         (select count(*)::integer from public.event_likes l where l.event_id = e.id),
         exists (select 1 from public.event_likes l where l.event_id = e.id and l.user_id = auth.uid()),
         null::text
  from home
  join public.nearby_universities n on n.university_id = home.id
  join public.universities theirs on theirs.id = n.linked_university_id and theirs.is_active
  join public.events e on e.university_id = theirs.id
  where (p_nearby_id is null or n.id = p_nearby_id)
    and (p_kind is null or p_kind = 'shared')
    and (p_event_id is null or e.id = p_event_id)
    and e.share_with_nearby and e.status = 'published' and e.ends_at > now()
    and private.distance_miles(home.latitude, home.longitude, theirs.latitude, theirs.longitude)
          <= home.next_door_radius_miles
  union all
  select 'external'::text, x.id, n.id, n.name, x.title, x.description, x.host_name, x.starts_at, x.ends_at,
         home.timezone, x.location_name, x.location_address, null::text, x.tags, null::integer,
         (select count(*)::integer from public.event_likes l where l.external_event_id = x.id),
         exists (select 1 from public.event_likes l where l.external_event_id = x.id and l.user_id = auth.uid()),
         x.source_url
  from home
  join public.nearby_universities n on n.university_id = home.id
  join public.external_events x on x.nearby_university_id = n.id
  where (p_nearby_id is null or n.id = p_nearby_id)
    and (p_kind is null or p_kind = 'external')
    and (p_event_id is null or x.id = p_event_id)
    and x.cancelled_at is null and x.ends_at > now();
$$;
revoke all on function private.next_door_event_rows(uuid, text, uuid) from public;

-- Nearby universities, closest first, with distance and upcoming event count.
create or replace function public.next_door_universities()
returns table (
  id                   uuid,
  name                 text,
  city                 text,
  state                text,
  latitude             numeric,
  longitude            numeric,
  website_url          text,
  linked_university_id uuid,
  on_get_active        boolean,
  distance_miles       numeric,
  event_count          integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('community.next_door', v_university) then
    raise exception 'Next Door isn''t available for your account' using errcode = '42501';
  end if;
  return query
  select n.id, n.name, n.city, n.state, n.latitude, n.longitude, n.website_url, n.linked_university_id,
         n.linked_university_id is not null,
         private.distance_miles(home.latitude, home.longitude, n.latitude, n.longitude),
         (select count(*)::integer from private.next_door_event_rows(n.id, null, null))
  from public.nearby_universities n
  join public.universities home on home.id = n.university_id
  where n.university_id = v_university
  order by 10 asc nulls last, n.name;
end;
$$;
revoke all on function public.next_door_universities() from public, anon;
grant execute on function public.next_door_universities() to authenticated;

-- Upcoming events for one neighbor, or one event (p_kind 'shared' | 'external').
create or replace function public.next_door_events(
  p_nearby_id uuid default null,
  p_kind text default null,
  p_event_id uuid default null
)
returns table (
  kind                 text,
  id                   uuid,
  nearby_university_id uuid,
  university_name      text,
  title                text,
  description          text,
  host_name            text,
  starts_at            timestamptz,
  ends_at              timestamptz,
  time_zone            text,
  location_name        text,
  location_address     text,
  image_path           text,
  tags                 text[],
  going_count          integer,
  like_count           integer,
  liked                boolean,
  source_url           text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('community.next_door', v_university) then
    raise exception 'Next Door isn''t available for your account' using errcode = '42501';
  end if;
  if p_kind is not null and p_kind not in ('shared', 'external') then
    raise exception 'Unknown event kind' using errcode = '22023';
  end if;
  return query
  select r.* from private.next_door_event_rows(p_nearby_id, p_kind, p_event_id) r
  order by r.starts_at, r.id
  limit 100;
end;
$$;
revoke all on function public.next_door_events(uuid, text, uuid) from public, anon;
grant execute on function public.next_door_events(uuid, text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Retire the 3000 Next Door post topic: fold those posts into the campus feed
-- -----------------------------------------------------------------------------
create or replace function private.can_view_post(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.posts p
    where p.id = p_post_id
      and (p.author_id = auth.uid()
           or private.has_permission('posts.moderate', p.university_id)
           or (private.has_permission('posts.view', p.university_id)
               and (p.audience = 'university' or private.viewer_sees_member_events())
               and (p.organization_id is null or private.can_view_org(p.organization_id))
               and p.under_review_at is null
               and not private.is_blocked_between(auth.uid(), p.author_id)))
  );
$$;

create or replace function private.user_can_view_post(p_user_id uuid, p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.posts p
    join public.profiles u on u.id = p_user_id
    left join public.organizations o on o.id = p.organization_id
    where p.id = p_post_id
      and u.university_id = p.university_id
      and private.user_has_role_permission(p_user_id, 'posts.view', p.university_id)
      and (p.audience = 'university' or private.user_sees_member_events(p_user_id, p.university_id))
      and (p.organization_id is null or o.status = 'active')
      and p.under_review_at is null
      and not private.is_blocked_between(p_user_id, p.author_id)
  );
$$;

drop policy "Members see posts they may see" on public.posts;
create policy "Members see posts they may see"
  on public.posts for select to authenticated
  using (
    author_id = (select auth.uid())
    or (select private.has_permission('posts.moderate', university_id))
    or ((select private.has_permission('posts.view', university_id))
        and (audience = 'university' or (select private.viewer_sees_member_events()))
        and (organization_id is null or (select private.can_view_org(organization_id)))
        and under_review_at is null
        and not private.is_blocked_between((select auth.uid()), author_id))
  );

create or replace function private.guard_post_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_recent integer;
  v_org public.organizations;
  v_event_kind public.event_host_kind;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.author_id := auth.uid();
    new.edited_at := null;
    new.created_at := now();
    new.like_count := 0;
    new.share_count := 0;
    new.under_review_at := null;
    select count(*) into v_recent from public.posts
    where author_id = auth.uid() and created_at > now() - interval '1 day';
    if v_recent >= 30 then
      raise exception 'You can publish up to 30 posts a day' using errcode = '54000';
    end if;
    if new.organization_id is not null then
      select * into v_org from public.organizations where id = new.organization_id;
      if not found or v_org.university_id <> new.university_id
         or not private.can_manage_org(new.organization_id) then
        raise exception 'You can only post for organizations you manage' using errcode = '42501';
      end if;
      if v_org.status <> 'active' then
        raise exception 'This organization is suspended and can''t post' using errcode = '23514';
      end if;
      new.audience := v_org.kind;
    else
      new.audience := case when private.is_school_host(auth.uid(), new.university_id)
                           then 'university'::public.event_host_kind else 'member' end;
    end if;
  else
    if new.author_id is distinct from old.author_id
       or new.university_id is distinct from old.university_id
       or new.organization_id is distinct from old.organization_id
       or new.event_id is distinct from old.event_id and new.event_id is not null
       or new.audience is distinct from old.audience
       or new.created_at is distinct from old.created_at
       or new.like_count is distinct from old.like_count
       or new.share_count is distinct from old.share_count
       or new.under_review_at is distinct from old.under_review_at then
      raise exception 'That post field can''t be changed' using errcode = '42501';
    end if;
    if new.body is distinct from old.body or new.image_path is distinct from old.image_path
       or new.event_id is distinct from old.event_id then
      new.edited_at := now();
    else
      new.edited_at := old.edited_at;
    end if;
  end if;

  new.body := btrim(new.body);

  if tg_op = 'INSERT' and new.event_id is not null then
    select e.host_kind into v_event_kind from public.events e
    where e.id = new.event_id and e.university_id = new.university_id and e.status = 'published';
    if not found then
      raise exception 'Link a published event from your university' using errcode = '23514';
    end if;
    if v_event_kind = 'member' then
      new.audience := 'member';
    end if;
  end if;

  if new.image_path is not null
     and new.image_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
    raise exception 'Post images must be uploaded to the post''s own folder' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.campus_feed(
  p_scope text default 'for_you',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (post_id uuid, reason text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_university uuid := private.current_university_id();
begin
  if v_uid is null or v_university is null or not private.has_permission('posts.view', v_university) then
    raise exception 'The feed is available to verified members' using errcode = '42501';
  end if;
  if p_scope is null or p_scope not in ('for_you', 'latest', 'school', 'organizations') then
    raise exception 'Unknown feed' using errcode = '22023';
  end if;

  return query
  with my_interests as (
    select pi.interest_key, i.category
    from public.profile_interests pi join public.interests i on i.key = pi.interest_key
    where pi.user_id = v_uid
  ),
  candidates as (
    select p.id, p.created_at, p.audience, p.like_count, p.share_count,
           e.starts_at as ev_starts, e.status as ev_status, e.tags as ev_tags, e.category as ev_category,
           exists (select 1 from public.event_registrations r
                   where r.event_id = p.event_id and r.user_id = v_uid) as going
    from public.posts p
    left join public.events e on e.id = p.event_id
    where p.university_id = v_university
      and p.under_review_at is null
      and p.created_at > now() - interval '90 days'
      and not exists (select 1 from public.post_hides h where h.user_id = v_uid and h.post_id = p.id)
      and case p_scope
            when 'school' then p.audience = 'university'
            when 'organizations' then p.organization_id is not null
            else true end
  ),
  scored as (
    select c.id, c.created_at,
      c.going and c.ev_starts > now() as going_upcoming,
      c.ev_status = 'published' and c.ev_starts > now() and c.ev_starts < now() + interval '7 days' as event_soon,
      (c.ev_tags && (select coalesce(array_agg(interest_key), '{}') from my_interests)
        or c.ev_category in (select category from my_interests)) as interest_match,
      c.audience = 'university' as school,
      c.like_count + c.share_count >= 10 as popular,
      100.0 / (1 + extract(epoch from (now() - c.created_at)) / 43200.0)
        + case when c.audience = 'university' then 15 else 0 end
        + case when c.going and c.ev_starts > now() then 30 else 0 end
        + case when c.ev_status = 'published' and c.ev_starts > now()
                    and c.ev_starts < now() + interval '7 days' then 15 else 0 end
        + case when c.ev_tags && (select coalesce(array_agg(interest_key), '{}') from my_interests)
                    or c.ev_category in (select category from my_interests) then 20 else 0 end
        + 5 * ln(1 + c.like_count) + 5 * ln(1 + c.share_count) as score
    from candidates c
  )
  select s.id,
         case when s.going_upcoming then 'You’re going'
              when s.interest_match then 'Matches your interests'
              when s.event_soon then 'Happening this week'
              when s.popular then 'Popular on campus'
              when s.school then 'From your school'
              else null end
  from scored s
  order by case when p_scope = 'for_you' then s.score end desc nulls last, s.created_at desc, s.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset least(greatest(coalesce(p_offset, 0), 0), 500);
end;
$$;

alter table public.posts drop column next_door_topic;
drop type public.next_door_topic;

-- -----------------------------------------------------------------------------
-- Reference data: Central State's coordinates and its first neighbor.
-- (Central State University itself is created in 0600; no-op elsewhere.)
-- -----------------------------------------------------------------------------
update public.universities set latitude = 39.716727, longitude = -83.879095
 where slug = 'central-state' and latitude is null;

insert into public.nearby_universities (university_id, name, city, state, latitude, longitude, website_url)
select u.id, 'Wilberforce University', 'Wilberforce', 'OH', 39.707500, -83.880560, 'https://www.wilberforce.edu'
from public.universities u
where u.slug = 'central-state'
on conflict do nothing;
