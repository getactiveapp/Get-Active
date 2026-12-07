-- 1800: Home polish (Jalen, Dec 7).
--   * Featured events: University Admins pick events for the Home carousel.
--     Admin-only, enforced by RLS; every feature/unfeature is audit logged.
--     Kept in its own table so public.events (and the functions that return
--     setof public.events) don't change shape.
--   * Events filter: search_events gains p_tags (match any of the given
--     interest keys) for the "Your interests" filter on the Events tab.

create table public.event_features (
  event_id      uuid primary key references public.events (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  featured_by   uuid references public.profiles (id) on delete set null,
  featured_at   timestamptz not null default now()
);

comment on table public.event_features is
  'Events a University Admin featured on Home. One row per featured event.';

create index event_features_university_idx on public.event_features (university_id, featured_at desc);
create index event_features_featured_by_idx on public.event_features (featured_by);

-- Server-owned fields: university comes from the event, the admin and time from
-- the session. Only published, not-yet-ended events can be featured, and at
-- most 10 per university at once.
create or replace function private.prepare_event_feature()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
begin
  select * into v_event from public.events where id = new.event_id;
  if not found then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  if v_event.status <> 'published' or v_event.ends_at <= now() then
    raise exception 'Only published, upcoming events can be featured' using errcode = '22023';
  end if;
  if (select count(*) from public.event_features f where f.university_id = v_event.university_id) >= 10 then
    raise exception 'Up to 10 events can be featured at once. Unfeature one first.'
      using errcode = '22023';
  end if;
  new.university_id := v_event.university_id;
  new.featured_by := auth.uid();
  new.featured_at := now();
  return new;
end;
$$;

create trigger event_features_prepare
  before insert on public.event_features
  for each row execute function private.prepare_event_feature();

create or replace function private.audit_event_feature()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.event_features := case when tg_op = 'DELETE' then old else new end;
  v_title text;
begin
  select title into v_title from public.events where id = v_row.event_id;
  perform private.write_audit(v_row.university_id,
    case when tg_op = 'DELETE' then 'event.unfeatured' else 'event.featured' end,
    'events', v_row.event_id::text, jsonb_build_object('title', v_title));
  return null;
end;
$$;

create trigger event_features_audit
  after insert or delete on public.event_features
  for each row execute function private.audit_event_feature();

revoke all on function private.prepare_event_feature() from public;
revoke all on function private.audit_event_feature() from public;

alter table public.event_features enable row level security;
revoke all on public.event_features from anon;
revoke update on public.event_features from authenticated;

-- Readable whenever the event itself is readable (the events policy applies to
-- the subquery, so alumni audience rules carry over).
create policy "Members see featured events they can see"
  on public.event_features for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id));

create policy "University admins feature events"
  on public.event_features for insert to authenticated
  with check (
    (select private.is_university_admin(
      (select e.university_id from public.events e where e.id = event_id)))
  );

create policy "University admins unfeature events"
  on public.event_features for delete to authenticated
  using ((select private.is_university_admin(university_id)));

-- -----------------------------------------------------------------------------
-- search_events: optional interest filter (any of p_tags).
-- -----------------------------------------------------------------------------
drop function public.search_events(text, text, timestamptz, timestamptz, text, integer, integer);

create function public.search_events(
  p_query         text default null,
  p_category      text default null,
  p_starts_after  timestamptz default null,
  p_starts_before timestamptz default null,
  p_sort          text default 'soonest',
  p_limit         integer default 20,
  p_offset        integer default 0,
  p_tags          text[] default null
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
    and (p_tags is null or cardinality(p_tags) = 0 or e.tags && p_tags)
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

revoke all on function public.search_events(text, text, timestamptz, timestamptz, text, integer, integer, text[]) from public, anon;
grant execute on function public.search_events(text, text, timestamptz, timestamptz, text, integer, integer, text[]) to authenticated;
