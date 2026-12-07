-- =============================================================================
-- 0900: Phase 3 — personalization (interests), in-app notifications with
--       user-controlled preferences, and campus search.
--
-- Spec §18 (Home: notifications, personalized recommendations based on
-- university, interests, activities...), §32 (notification types and
-- user-controlled preferences), §33 (search & discovery), §46 (strict
-- per-university separation).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Interests catalog (global) and each member's picks.
-- -----------------------------------------------------------------------------
create table public.interests (
  key        text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  label      text not null check (char_length(label) between 2 and 40),
  category   text not null check (category in
               ('sports', 'arts', 'culture', 'community', 'career', 'lifestyle', 'academics')),
  sort_order smallint not null default 0
);

comment on table public.interests is
  'Shared interest catalog used for personalization and (Phase 7) Friend Finder.';

insert into public.interests (key, label, category, sort_order) values
  ('football',          'Football',              'sports',    10),
  ('basketball',        'Basketball',            'sports',    11),
  ('track_field',       'Track & Field',         'sports',    12),
  ('volleyball',        'Volleyball',            'sports',    13),
  ('baseball_softball', 'Baseball & Softball',   'sports',    14),
  ('soccer',            'Soccer',                'sports',    15),
  ('fitness',           'Fitness & Wellness',    'sports',    16),
  ('esports_gaming',    'Gaming & Esports',      'sports',    17),
  ('music',             'Music',                 'arts',      20),
  ('marching_band',     'Marching Band',         'arts',      21),
  ('choir_gospel',      'Choir & Gospel',        'arts',      22),
  ('dance',             'Dance',                 'arts',      23),
  ('step_stroll',       'Step & Stroll',         'arts',      24),
  ('theatre',           'Theatre',               'arts',      25),
  ('visual_arts',       'Visual Arts',           'arts',      26),
  ('film_photo',        'Film & Photography',    'arts',      27),
  ('poetry_writing',    'Poetry & Writing',      'arts',      28),
  ('fashion',           'Fashion',               'lifestyle', 30),
  ('food',              'Food',                  'lifestyle', 31),
  ('faith',             'Faith & Spirituality',  'lifestyle', 32),
  ('outdoors',          'Outdoors',              'lifestyle', 33),
  ('greek_life',        'Greek Life',            'culture',   40),
  ('homecoming',        'Homecoming',            'culture',   41),
  ('hbcu_culture',      'HBCU Culture',          'culture',   42),
  ('student_government','Student Government',    'community', 50),
  ('community_service', 'Community Service',     'community', 51),
  ('politics_activism', 'Politics & Activism',   'community', 52),
  ('mentorship',        'Mentorship',            'community', 53),
  ('entrepreneurship',  'Entrepreneurship',      'career',    60),
  ('tech',              'Tech & Coding',         'career',    61),
  ('business_finance',  'Business & Finance',    'career',    62),
  ('internships_careers','Internships & Careers','career',    63),
  ('health_sciences',   'Health Sciences',       'academics', 70),
  ('engineering',       'Engineering',           'academics', 71),
  ('education',         'Education',             'academics', 72),
  ('study_groups',      'Study Groups',          'academics', 73),
  ('research',          'Research',              'academics', 74);

create table public.profile_interests (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  interest_key text not null references public.interests (key) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (user_id, interest_key)
);
create index profile_interests_interest_idx on public.profile_interests (interest_key);

-- At most 10 interests per member (keeps recommendations meaningful).
create or replace function private.limit_profile_interests()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.profile_interests where user_id = new.user_id) >= 10 then
    raise exception 'You can pick up to 10 interests' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger profile_interests_limit
  before insert on public.profile_interests
  for each row execute function private.limit_profile_interests();

alter table public.interests enable row level security;
alter table public.profile_interests enable row level security;

create policy "Interest catalog is visible to signed-in users"
  on public.interests for select to authenticated using (true);

create policy "Members manage their own interests"
  on public.profile_interests for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Same visibility as profiles: verified members of the same university.
create policy "Verified members see interests at their university"
  on public.profile_interests for select to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = profile_interests.user_id
        and p.verification_status = 'verified'
        and p.university_id = (select private.current_university_id())
        and (select private.has_permission('posts.view', p.university_id))
    )
  );

-- -----------------------------------------------------------------------------
-- Notifications (in-app). Push delivery is Phase 12; the same rows and
-- preferences will drive it.
-- -----------------------------------------------------------------------------
create type public.notification_category as enum (
  'account',                  -- verification, role and application decisions (always on)
  'event_reminders',          -- §32 event reminders and event-start notifications
  'attendance',               -- §32 I'm Here availability and attendance confirmation
  'posts',                    -- §32 Organization, Faculty/Staff and Active Alum posts
  'event_changes',            -- §32 event changes
  'university_announcements', -- §32 university announcements
  'shared_posts',             -- §32 shared posts
  'hype_man'                  -- §32 appropriate HYPE MAN recommendations
);

create table public.notifications (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  university_id uuid references public.universities (id) on delete cascade,
  category      public.notification_category not null,
  title         text not null check (char_length(title) between 1 and 120),
  body          text not null default '' check (char_length(body) <= 500),
  -- In-app destination, e.g. {"route": "/active-member"}. Validated by the client.
  data          jsonb not null default '{}'::jsonb,
  read_at       timestamptz,
  created_at    timestamptz not null default now()
);

create index notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index notifications_user_unread_idx on public.notifications (user_id) where read_at is null;
create index notifications_university_idx on public.notifications (university_id);

create table public.notification_preferences (
  user_id         uuid not null references public.profiles (id) on delete cascade,
  category        public.notification_category not null,
  in_app_enabled  boolean not null default true,
  updated_at      timestamptz not null default now(),
  primary key (user_id, category),
  constraint notification_preferences_account_always_on
    check (category <> 'account' or in_app_enabled)
);

create trigger notification_preferences_set_updated_at
  before update on public.notification_preferences
  for each row execute function private.set_updated_at();

-- The only way notifications are created. Respects the recipient's preference.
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
  if p_category <> 'account' and exists (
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

revoke all on function private.notify(uuid, public.notification_category, text, text, jsonb) from public;

-- Members may only mark their own notifications read/unread.
create or replace function private.guard_notification_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  if (to_jsonb(new) - 'read_at') is distinct from (to_jsonb(old) - 'read_at') then
    raise exception 'Only the read state of a notification can change' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger notifications_guard_update
  before update on public.notifications
  for each row execute function private.guard_notification_update();

alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;

create policy "Members read their own notifications"
  on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members mark their own notifications read"
  on public.notifications for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "Members delete their own notifications"
  on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));
-- No INSERT policy: only private.notify() creates notifications.

create policy "Members manage their own notification preferences"
  on public.notification_preferences for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.mark_all_notifications_read()
returns integer
language sql
security invoker
set search_path = ''
as $$
  with updated as (
    update public.notifications set read_at = now()
    where user_id = (select auth.uid()) and read_at is null
    returning 1
  )
  select count(*)::integer from updated;
$$;

revoke all on function public.mark_all_notifications_read() from public, anon;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- Live unread badge: Realtime delivers only rows the subscriber may SELECT (RLS).
alter publication supabase_realtime add table public.notifications;

-- -----------------------------------------------------------------------------
-- Real notification sources available now (account lifecycle). Later phases
-- add event, attendance, post, announcement and HYPE MAN sources.
-- -----------------------------------------------------------------------------
create or replace function private.notify_profile_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_university text;
begin
  select u.name into v_university from public.universities u where u.id = new.university_id;

  if new.verification_status is distinct from old.verification_status then
    if new.verification_status = 'verified' then
      perform private.notify(new.id, 'account', 'You’re verified',
        format('Welcome to Get Active at %s.', coalesce(v_university, 'your university')),
        '{"route": "/profile"}');
    elsif new.verification_status = 'rejected' then
      perform private.notify(new.id, 'account', 'Verification declined',
        coalesce(new.verification_note, 'Your university couldn’t confirm this account.'),
        '{}');
    end if;
  end if;
  return new;
end;
$$;

create trigger profiles_notify_change
  after update of verification_status on public.profiles
  for each row execute function private.notify_profile_change();

create or replace function private.notify_application_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    perform private.notify(
      new.applicant_id,
      'account',
      case when new.status = 'approved' then 'You’re an Active Member'
           else 'Active Member application declined' end,
      case when new.status = 'approved'
           then format('%s was approved. Your creator tools are on.', new.organization_name)
           else coalesce(new.review_notes, format('%s wasn’t approved.', new.organization_name)) end,
      '{"route": "/active-member"}'
    );
  end if;
  return new;
end;
$$;

create trigger active_member_applications_notify_decision
  after update of status on public.active_member_applications
  for each row execute function private.notify_application_decision();

-- -----------------------------------------------------------------------------
-- Campus search (§33). SECURITY DEFINER because an Active Member's approved
-- organization name lives on their (private) application; it returns only
-- directory fields, only to verified members, only for their own university.
-- Content types are added here as their phases ship (events, posts, Yard...).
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
  v_pattern := '%' || replace(replace(replace(left(v_query, 60), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  select 'active_member'::text,
         p.id,
         p.display_name,
         coalesce(org.organization_name, 'Active Member'),
         p.avatar_path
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
  order by p.display_name, p.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function public.search_campus(text, integer, integer) from public, anon;
grant execute on function public.search_campus(text, integer, integer) to authenticated;
