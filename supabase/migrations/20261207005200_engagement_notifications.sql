-- 5200: Engagement notifications (spec §32 "Organization, Faculty/Staff, and Active Alum posts" and
-- "Appropriate HYPE MAN recommendations"). No following: who hears about something comes from what
-- they already chose to do (I'm Going) or the interests they picked.
--
--   * New posts (category posts): when an organization, Faculty / Staff, a University Admin or an
--     Active Alum posts, members who are going to an upcoming event from the same organization /
--     host (or the event the post is about) get one notification. At most one per host per member
--     per 24 hours; blocked members and members outside the post's audience are skipped.
--   * HYPE MAN picks (category hype_man): once a week (Monday 9 AM campus time), members with
--     interests get one notification about up to 3 upcoming events in the next 7 days that match
--     their interests and that they aren't going to yet. Nothing is sent when nothing matches.

-- -----------------------------------------------------------------------------
-- Post notifications
-- -----------------------------------------------------------------------------
create or replace function private.notify_new_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author public.profiles;
  v_org_name text;
  v_source text;
  v_from text;
  r record;
begin
  -- Posts held for review are announced only if they're published later (not here).
  if new.under_review_at is not null then
    return null;
  end if;
  select * into v_author from public.profiles p where p.id = new.author_id;
  if v_author.id is null then
    return null;
  end if;
  if new.organization_id is not null then
    select o.name into v_org_name from public.organizations o where o.id = new.organization_id;
    v_source := 'organization:' || new.organization_id::text;
    v_from := coalesce(v_org_name, v_author.display_name);
  elsif v_author.account_type in ('faculty', 'staff', 'active_alum')
        or private.is_university_admin_user(v_author.id, new.university_id) then
    v_source := 'author:' || v_author.id::text;
    v_from := v_author.display_name;
  else
    return null;
  end if;

  for r in
    select distinct er.user_id
    from public.event_registrations er
    join public.events e on e.id = er.event_id
    where e.university_id = new.university_id
      and e.status = 'published' and e.ends_at > now()
      and (e.id = new.event_id
           or (new.organization_id is not null and e.organization_id = new.organization_id)
           or (new.organization_id is null and e.created_by = new.author_id))
      and er.user_id <> new.author_id
  loop
    continue when private.is_blocked_between(r.user_id, new.author_id);
    continue when not private.event_audience_allows(r.user_id, new.university_id, new.audience,
                                                    new.author_id);
    continue when exists (
      select 1 from public.notifications n
      where n.user_id = r.user_id and n.category = 'posts'
        and n.data ->> 'source' = v_source and n.created_at > now() - interval '24 hours');
    perform private.notify(r.user_id, 'posts', left('New post from ' || v_from, 120),
      left(regexp_replace(new.body, '\s+', ' ', 'g'), 140),
      jsonb_build_object('route', '/posts/' || new.id::text, 'post_id', new.id, 'source', v_source));
  end loop;
  return null;
end;
$$;
revoke all on function private.notify_new_post() from public;

create trigger posts_notify_new
  after insert on public.posts
  for each row execute function private.notify_new_post();

create index notifications_posts_source_idx on public.notifications (user_id, (data ->> 'source'), created_at)
  where category = 'posts';

-- -----------------------------------------------------------------------------
-- HYPE MAN picks
-- -----------------------------------------------------------------------------
create table private.hype_man_picks_sent (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  week_start date not null,
  event_count integer not null,
  created_at timestamptz not null default now(),
  primary key (user_id, week_start)
);
revoke all on private.hype_man_picks_sent from public, anon, authenticated;

-- p_force: run now for every school regardless of the local hour (tests, manual runs).
create or replace function private.send_hype_man_picks(p_force boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  u record;
  m record;
  v_local timestamp;
  v_week date;
  v_sent integer := 0;
  v_body text;
begin
  for u in select un.id, un.timezone from public.universities un loop
    v_local := now() at time zone u.timezone;
    continue when not p_force and not (extract(isodow from v_local) = 1 and extract(hour from v_local) = 9);
    v_week := date_trunc('week', v_local)::date;
    for m in
      select p.id as user_id, picks.events
      from public.profiles p
      cross join lateral (
        select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'starts_at', x.starts_at)
                         order by x.starts_at) as events
        from (
          select e.id, e.title, e.starts_at
          from public.events e
          where e.university_id = u.id and e.status = 'published'
            and e.starts_at > now() and e.starts_at < now() + interval '7 days'
            and e.tags && array(select pi.interest_key from public.profile_interests pi
                                where pi.user_id = p.id)
            and e.created_by is distinct from p.id
            and private.event_audience_allows(p.id, u.id, e.host_kind, e.created_by)
            and not exists (select 1 from public.event_registrations er
                            where er.event_id = e.id and er.user_id = p.id)
            and not private.is_blocked_between(p.id, e.created_by)
          order by e.starts_at
          limit 3) x
      ) picks
      where p.university_id = u.id and p.verification_status = 'verified'
        and picks.events is not null
        and not exists (select 1 from private.hype_man_picks_sent s
                        where s.user_id = p.id and s.week_start = v_week)
    loop
      v_body := (m.events -> 0 ->> 'title') || ' ('
                || private.format_event_time((m.events -> 0 ->> 'starts_at')::timestamptz, u.id) || ')'
                || case jsonb_array_length(m.events)
                     when 1 then ' matches your interests.'
                     else ' and ' || (jsonb_array_length(m.events) - 1)::text || ' more '
                          || case when jsonb_array_length(m.events) = 2 then 'event' else 'events' end
                          || ' match your interests this week.' end;
      perform private.notify(m.user_id, 'hype_man', 'HYPE MAN picks for your week', v_body,
        jsonb_build_object(
          'route', case when jsonb_array_length(m.events) = 1
                        then '/events/' || (m.events -> 0 ->> 'id') else '/events' end,
          'event_ids', (select jsonb_agg(ev -> 'id') from jsonb_array_elements(m.events) ev)));
      insert into private.hype_man_picks_sent (user_id, week_start, event_count)
      values (m.user_id, v_week, jsonb_array_length(m.events));
      v_sent := v_sent + 1;
    end loop;
    delete from private.hype_man_picks_sent s where s.week_start < v_week - 60;
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.send_hype_man_picks(boolean) from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('get-active-hype-man-picks', '5 * * * *', 'select private.send_hype_man_picks()');
  else
    raise notice 'pg_cron not available here; HYPE MAN picks are not scheduled';
  end if;
end;
$$;
