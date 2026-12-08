-- =============================================================================
-- 3000: Phase 7 — Social (spec §9, §13, §16, §17, §24, §25, §26, §32, §33, §44,
-- §45). Builds on the Phase 6 posts table; no second posts table.
--
--   * Campus feed, not a following feed: there is no follow, no follower
--     counts and no follower-based ranking (Jalen, 2026-12-08). The feed ranks
--     posts from the member's own university by recency, school posts, events
--     they're going to, their interests and campus engagement.
--   * Next Door: campus community posts (a topic on a post). Same posting rule
--     as every post (posts.create) plus community.next_door; only members with
--     community.next_door see them (Alumni and Active Alum don't have it).
--   * Likes (posts.interact): one per member per post; only counts are shown.
--   * Sharing: outside the app (share sheet, counted) or to Friend Finder
--     connections in the app (a "shared_posts" notification, no message text:
--     there is no direct messaging, §17).
--   * Friend Finder: opt-in and mutual. Only members who turned it on appear,
--     and only to others who turned it on. Matches on shared interests, the
--     same class year and (if both allow it) upcoming events both are going to.
--     No location, email or other private fields. Students and Active Members
--     match with each other; Faculty and Staff with each other.
--     Connections are mutual (request + accept), private and never counted.
--   * Moderation: report posts and users, hide a post from your feed, block a
--     member (both ways), posts with 3+ open reports go under review (hidden
--     until a moderator decides), moderators remove posts or dismiss reports.
--   * Rate limits on likes, shares, reports, blocks and connection requests.
-- Every rule is enforced here (RLS, guard triggers and checked RPCs).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Posts: Next Door topic, counters, review state
-- -----------------------------------------------------------------------------
create type public.next_door_topic as enum (
  'discussion', 'recommendation', 'happening', 'community_info', 'campus_activity'
);

alter table public.posts
  add column next_door_topic public.next_door_topic,
  add column like_count      integer not null default 0 check (like_count >= 0),
  add column share_count     integer not null default 0 check (share_count >= 0),
  add column under_review_at timestamptz;

comment on column public.posts.next_door_topic is
  'Set = a Next Door community post (spec §25). Chosen when posting; can''t change later.';
comment on column public.posts.under_review_at is
  'Set by the database when 3 or more members report the post; hidden from everyone but the author and moderators until a moderator decides.';

create index posts_next_door_idx on public.posts (university_id, created_at desc)
  where next_door_topic is not null;

-- -----------------------------------------------------------------------------
-- Blocks (both directions)
-- -----------------------------------------------------------------------------
create table public.user_blocks (
  blocker_id    uuid not null references public.profiles (id) on delete cascade,
  blocked_id    uuid not null references public.profiles (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_not_self check (blocker_id <> blocked_id)
);
create index user_blocks_blocked_idx on public.user_blocks (blocked_id);
create index user_blocks_university_idx on public.user_blocks (university_id);

create or replace function private.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null and p_b is not null and exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a)
  );
$$;
revoke all on function private.is_blocked_between(uuid, uuid) from public;
grant execute on function private.is_blocked_between(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Post visibility (replaces the 2600 rule): adds Next Door, review state and
-- blocks. Authors and moderators always see a post.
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
               and (p.next_door_topic is null
                    or private.has_permission('community.next_door', p.university_id))
               and p.under_review_at is null
               and not private.is_blocked_between(auth.uid(), p.author_id)))
  );
$$;

-- Same rule for any member (used before notifying a share recipient).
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
      and (p.next_door_topic is null
           or private.user_has_role_permission(p_user_id, 'community.next_door', p.university_id))
      and p.under_review_at is null
      and not private.is_blocked_between(p_user_id, p.author_id)
  );
$$;
revoke all on function private.user_can_view_post(uuid, uuid) from public;

drop policy "Members see posts they may see" on public.posts;
create policy "Members see posts they may see"
  on public.posts for select to authenticated
  using (
    author_id = (select auth.uid())
    or (select private.has_permission('posts.moderate', university_id))
    or ((select private.has_permission('posts.view', university_id))
        and (audience = 'university' or (select private.viewer_sees_member_events()))
        and (organization_id is null or (select private.can_view_org(organization_id)))
        and (next_door_topic is null
             or (select private.has_permission('community.next_door', university_id)))
        and under_review_at is null
        and not private.is_blocked_between((select auth.uid()), author_id))
  );

-- Write guard (replaces 2600): adds the Next Door rule and protects the
-- counters and review state, which only the database maintains.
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
    if new.next_door_topic is not null
       and not private.has_permission('community.next_door', new.university_id) then
      raise exception 'You can''t post to Next Door' using errcode = '42501';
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
       or new.next_door_topic is distinct from old.next_door_topic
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

-- -----------------------------------------------------------------------------
-- Likes
-- -----------------------------------------------------------------------------
create table public.post_likes (
  post_id    uuid not null references public.posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_likes_user_idx on public.post_likes (user_id, created_at desc);

create or replace function private.guard_post_like()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  new.user_id := auth.uid();
  new.created_at := now();
  if (select count(*) from public.post_likes
      where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 120 then
    raise exception 'You''re liking posts too fast. Try again later.' using errcode = '54000';
  end if;
  return new;
end;
$$;

create trigger post_likes_guard
  before insert on public.post_likes
  for each row execute function private.guard_post_like();

create or replace function private.maintain_post_like_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set like_count = like_count + 1 where id = new.post_id;
  else
    update public.posts set like_count = greatest(like_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end;
$$;

create trigger post_likes_count
  after insert or delete on public.post_likes
  for each row execute function private.maintain_post_like_count();

alter table public.post_likes enable row level security;
revoke all on public.post_likes from anon;
revoke update on public.post_likes from authenticated;

-- Members see only their own likes; everyone sees counts on the post.
create policy "Members see their own likes"
  on public.post_likes for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members like posts they can see"
  on public.post_likes for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select private.has_permission('posts.interact', private.current_university_id()))
    and private.can_view_post(post_id)
  );
create policy "Members remove their own likes"
  on public.post_likes for delete to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Hide a post from your own feed
-- -----------------------------------------------------------------------------
create table public.post_hides (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  post_id    uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index post_hides_post_idx on public.post_hides (post_id);

alter table public.post_hides enable row level security;
revoke all on public.post_hides from anon;
revoke update on public.post_hides from authenticated;
create policy "Members see what they hid"
  on public.post_hides for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members hide posts they can see"
  on public.post_hides for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_view_post(post_id));
create policy "Members unhide posts"
  on public.post_hides for delete to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Blocks: RLS + guard
-- -----------------------------------------------------------------------------
create or replace function private.guard_user_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') and auth.uid() is null then
    return new;
  end if;
  new.blocker_id := auth.uid();
  new.created_at := now();
  if v_university is null or not private.has_permission('posts.view', v_university) then
    raise exception 'Only verified members can block' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p
                 where p.id = new.blocked_id and p.university_id = v_university) then
    raise exception 'That member isn''t at your university' using errcode = '23514';
  end if;
  if (select count(*) from public.user_blocks where blocker_id = auth.uid()) >= 500 then
    raise exception 'You can block up to 500 members' using errcode = '54000';
  end if;
  new.university_id := v_university;
  -- Blocking ends any Friend Finder connection or request between the two.
  delete from public.friend_connections c
  where (c.requester_id = new.blocker_id and c.addressee_id = new.blocked_id)
     or (c.requester_id = new.blocked_id and c.addressee_id = new.blocker_id);
  return new;
end;
$$;

alter table public.user_blocks enable row level security;
revoke all on public.user_blocks from anon;
revoke update on public.user_blocks from authenticated;
create policy "Members see who they blocked"
  on public.user_blocks for select to authenticated
  using (blocker_id = (select auth.uid()));
create policy "Members block others"
  on public.user_blocks for insert to authenticated
  with check (blocker_id = (select auth.uid()) and blocked_id <> (select auth.uid()));
create policy "Members unblock"
  on public.user_blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

-- Names of the members I blocked (profiles RLS may hide them otherwise).
create or replace function public.my_blocked_members()
returns table (user_id uuid, display_name text, avatar_path text, blocked_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.blocked_id, p.display_name, p.avatar_path, b.created_at
  from public.user_blocks b
  join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = auth.uid()
  order by b.created_at desc;
$$;
revoke all on function public.my_blocked_members() from public, anon;
grant execute on function public.my_blocked_members() to authenticated;

-- -----------------------------------------------------------------------------
-- Friend Finder: opt-in settings and mutual connections
-- -----------------------------------------------------------------------------
create table public.friend_finder_settings (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  university_id      uuid not null references public.universities (id) on delete cascade,
  discoverable       boolean not null default false,
  show_class_year    boolean not null default true,
  show_shared_events boolean not null default false,
  intro              text not null default '' check (char_length(intro) <= 140),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index friend_finder_settings_university_idx
  on public.friend_finder_settings (university_id) where discoverable;

comment on table public.friend_finder_settings is
  'Friend Finder is off until a member turns it on (spec §24 privacy controls). Read only by its owner; others see matches only through friend_finder_matches().';

create trigger friend_finder_settings_set_updated_at
  before update on public.friend_finder_settings
  for each row execute function private.set_updated_at();

create or replace function private.guard_friend_finder_settings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') and auth.uid() is null then
    return new;
  end if;
  new.user_id := auth.uid();
  new.university_id := private.current_university_id();
  new.intro := btrim(new.intro);
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

create trigger friend_finder_settings_guard
  before insert or update on public.friend_finder_settings
  for each row execute function private.guard_friend_finder_settings();

alter table public.friend_finder_settings enable row level security;
revoke all on public.friend_finder_settings from anon;
create policy "Members read their Friend Finder settings"
  on public.friend_finder_settings for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members with Friend Finder save their settings"
  on public.friend_finder_settings for insert to authenticated
  with check (user_id = (select auth.uid())
              and (select private.has_permission('community.friend_finder', private.current_university_id())));
create policy "Members with Friend Finder update their settings"
  on public.friend_finder_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid())
              and (select private.has_permission('community.friend_finder', private.current_university_id())));
create policy "Members delete their Friend Finder settings"
  on public.friend_finder_settings for delete to authenticated
  using (user_id = (select auth.uid()));

-- Which Friend Finder group a member is in: students with students, Faculty
-- and Staff with each other. Alumni don't have Friend Finder.
create or replace function private.friend_finder_group(p_account_type public.account_type)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_account_type in ('student', 'active_member') then 'student'
    when p_account_type in ('faculty', 'staff') then 'employee'
    else null end;
$$;

-- Can p_user use Friend Finder right now (permission + turned on)?
create or replace function private.friend_finder_active(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.friend_finder_settings s
    join public.profiles p on p.id = s.user_id
    where s.user_id = p_user_id and s.discoverable
      and p.university_id = s.university_id
      and private.friend_finder_group(p.account_type) is not null
      and private.user_has_role_permission(p_user_id, 'community.friend_finder', p.university_id)
  );
$$;
revoke all on function private.friend_finder_active(uuid) from public;

create type public.connection_status as enum ('pending', 'accepted', 'declined');

create table public.friend_connections (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete cascade,
  requester_id  uuid not null references public.profiles (id) on delete cascade,
  addressee_id  uuid not null references public.profiles (id) on delete cascade,
  status        public.connection_status not null default 'pending',
  created_at    timestamptz not null default now(),
  responded_at  timestamptz,
  constraint friend_connections_not_self check (requester_id <> addressee_id)
);
create unique index friend_connections_pair_key on public.friend_connections
  (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index friend_connections_addressee_idx on public.friend_connections (addressee_id, status);
create index friend_connections_requester_idx on public.friend_connections (requester_id, created_at desc);
create index friend_connections_university_idx on public.friend_connections (university_id);

comment on table public.friend_connections is
  'Mutual Friend Finder connections (not follows). Private to the two members and never counted or shown to anyone else.';

alter table public.friend_connections enable row level security;
revoke all on public.friend_connections from anon;
revoke insert, update on public.friend_connections from authenticated;
create policy "Members see their own connections"
  on public.friend_connections for select to authenticated
  using (requester_id = (select auth.uid()) or addressee_id = (select auth.uid()));
-- Remove an accepted connection, cancel your own request, or clear a request you declined.
create policy "Members remove their connections"
  on public.friend_connections for delete to authenticated
  using (
    (status = 'accepted' and (requester_id = (select auth.uid()) or addressee_id = (select auth.uid())))
    or (status = 'pending' and requester_id = (select auth.uid()))
    or (status = 'declined' and addressee_id = (select auth.uid()))
  );

create trigger user_blocks_guard
  before insert on public.user_blocks
  for each row execute function private.guard_user_block();

-- Matches: people at my university in my group who also turned Friend Finder
-- on, not blocked either way, with at least one thing in common (or the
-- interest I filtered by). Only directory fields; no email, no location.
create or replace function public.friend_finder_matches(
  p_interest text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  user_id           uuid,
  display_name      text,
  avatar_path       text,
  account_type      public.account_type,
  class_year        smallint,
  intro             text,
  shared_interests  text[],
  shared_events     text[],
  same_class_year   boolean,
  connection_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
  v_my_settings public.friend_finder_settings;
begin
  select * into v_me from public.profiles where id = v_uid;
  if v_uid is null or v_me.university_id is null
     or not private.has_permission('community.friend_finder', v_me.university_id)
     or private.friend_finder_group(v_me.account_type) is null then
    raise exception 'Friend Finder isn''t available for your account' using errcode = '42501';
  end if;
  select * into v_my_settings from public.friend_finder_settings where friend_finder_settings.user_id = v_uid;
  if not coalesce(v_my_settings.discoverable, false) then
    raise exception 'Turn on Friend Finder to see classmates' using errcode = '42501';
  end if;
  if p_interest is not null and not exists (select 1 from public.interests i where i.key = p_interest) then
    raise exception 'Unknown interest' using errcode = '22023';
  end if;

  return query
  with mine as (
    select pi.interest_key from public.profile_interests pi where pi.user_id = v_uid
  ),
  my_events as (
    select r.event_id from public.event_registrations r
    join public.events e on e.id = r.event_id
    where r.user_id = v_uid and e.status = 'published' and e.ends_at > now()
  ),
  candidates as (
    select p.id, p.display_name, p.avatar_path, p.account_type, p.graduation_year, s.intro,
           s.show_class_year, s.show_shared_events
    from public.friend_finder_settings s
    join public.profiles p on p.id = s.user_id
    where s.discoverable
      and s.university_id = v_me.university_id
      and p.university_id = v_me.university_id
      and p.verification_status = 'verified'
      and p.id <> v_uid
      and private.friend_finder_group(p.account_type) = private.friend_finder_group(v_me.account_type)
      and private.user_has_role_permission(p.id, 'community.friend_finder', v_me.university_id)
      and not private.is_blocked_between(v_uid, p.id)
      and (p_interest is null or exists (
            select 1 from public.profile_interests pi where pi.user_id = p.id and pi.interest_key = p_interest))
  ),
  scored as (
    select c.*,
      coalesce((select array_agg(i.label order by i.sort_order)
                from public.profile_interests pi
                join public.interests i on i.key = pi.interest_key
                where pi.user_id = c.id and pi.interest_key in (select interest_key from mine)), '{}') as interests,
      case when c.show_shared_events and v_my_settings.show_shared_events then
        coalesce((select array_agg(e.title order by e.starts_at)
                  from public.event_registrations r
                  join public.events e on e.id = r.event_id
                  where r.user_id = c.id and r.event_id in (select event_id from my_events)), '{}')
      else '{}' end as events,
      (c.show_class_year and v_my_settings.show_class_year and c.graduation_year is not null
        and c.graduation_year = v_me.graduation_year) as same_year
    from candidates c
  )
  select s.id, s.display_name, s.avatar_path, s.account_type,
         case when s.show_class_year then s.graduation_year end,
         s.intro,
         s.interests,
         s.events[1:3],
         s.same_year,
         coalesce((select case
                     when fc.status = 'accepted' then 'connected'
                     when fc.status = 'pending' and fc.requester_id = v_uid then 'requested'
                     when fc.status = 'pending' then 'incoming'
                     when fc.status = 'declined' and fc.requester_id = v_uid then 'requested'
                     else 'none' end
                   from public.friend_connections fc
                   where least(fc.requester_id, fc.addressee_id) = least(v_uid, s.id)
                     and greatest(fc.requester_id, fc.addressee_id) = greatest(v_uid, s.id)), 'none')
  from scored s
  where p_interest is not null or cardinality(s.interests) > 0 or cardinality(s.events) > 0 or s.same_year
  order by cardinality(s.interests) * 2 + cardinality(s.events) * 3 + (case when s.same_year then 1 else 0 end) desc,
           s.display_name, s.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.friend_finder_matches(text, integer, integer) from public, anon;
grant execute on function public.friend_finder_matches(text, integer, integer) to authenticated;

-- Ask to connect. A declined request can't be re-sent for 30 days; the person
-- isn't told it was declined. If they already asked you, this accepts.
create or replace function public.request_connection(p_user_id uuid)
returns public.connection_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_me public.profiles;
  v_them public.profiles;
  v_row public.friend_connections;
  v_exists boolean;
begin
  select * into v_me from public.profiles where id = v_uid;
  if v_uid is null or not private.friend_finder_active(v_uid) then
    raise exception 'Turn on Friend Finder to connect with classmates' using errcode = '42501';
  end if;
  select * into v_them from public.profiles where id = p_user_id;
  if not found or p_user_id = v_uid or v_them.university_id is distinct from v_me.university_id
     or not private.friend_finder_active(p_user_id)
     or private.friend_finder_group(v_them.account_type) is distinct from private.friend_finder_group(v_me.account_type)
     or private.is_blocked_between(v_uid, p_user_id) then
    raise exception 'You can''t connect with this member' using errcode = '42501';
  end if;

  select * into v_row from public.friend_connections fc
  where least(fc.requester_id, fc.addressee_id) = least(v_uid, p_user_id)
    and greatest(fc.requester_id, fc.addressee_id) = greatest(v_uid, p_user_id)
  for update;
  v_exists := found;

  if v_exists then
    if v_row.status = 'accepted' then
      return 'accepted';
    elsif v_row.status = 'pending' and v_row.requester_id = v_uid then
      return 'pending';
    elsif v_row.status = 'pending' then
      update public.friend_connections set status = 'accepted', responded_at = now() where id = v_row.id;
      perform private.notify(p_user_id, 'friend_finder', 'Connection accepted',
        format('You and %s are connected on Friend Finder.', coalesce(nullif(v_me.display_name, ''), 'a classmate')),
        '{"route": "/friend-finder"}');
      return 'accepted';
    elsif v_row.requester_id = v_uid and v_row.created_at > now() - interval '30 days' then
      return 'pending';  -- declined recently; looks the same to the requester
    end if;
  end if;

  if (select count(*) from public.friend_connections fc
      where fc.requester_id = v_uid and fc.created_at > now() - interval '1 day') >= 20 then
    raise exception 'You can send up to 20 requests a day' using errcode = '54000';
  end if;

  if v_exists then
    update public.friend_connections
       set requester_id = v_uid, addressee_id = p_user_id, status = 'pending',
           created_at = now(), responded_at = null
     where id = v_row.id;
  else
    insert into public.friend_connections (university_id, requester_id, addressee_id)
    values (v_me.university_id, v_uid, p_user_id);
  end if;
  perform private.notify(p_user_id, 'friend_finder', 'New Friend Finder request',
    format('%s wants to connect on Friend Finder.', coalesce(nullif(v_me.display_name, ''), 'A classmate')),
    '{"route": "/friend-finder"}');
  return 'pending';
end;
$$;
revoke all on function public.request_connection(uuid) from public, anon;
grant execute on function public.request_connection(uuid) to authenticated;

create or replace function public.respond_connection(p_connection_id uuid, p_accept boolean)
returns public.connection_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.friend_connections;
  v_name text;
begin
  select * into v_row from public.friend_connections
  where id = p_connection_id and addressee_id = auth.uid() and status = 'pending'
  for update;
  if not found then
    raise exception 'That request isn''t waiting for you' using errcode = '42501';
  end if;
  if p_accept and private.is_blocked_between(v_row.requester_id, v_row.addressee_id) then
    raise exception 'You can''t connect with this member' using errcode = '42501';
  end if;
  update public.friend_connections
     set status = case when p_accept then 'accepted'::public.connection_status else 'declined' end,
         responded_at = now()
   where id = v_row.id;
  if p_accept then
    select display_name into v_name from public.profiles where id = auth.uid();
    perform private.notify(v_row.requester_id, 'friend_finder', 'Connection accepted',
      format('You and %s are connected on Friend Finder.', coalesce(nullif(v_name, ''), 'a classmate')),
      '{"route": "/friend-finder"}');
  end if;
  return case when p_accept then 'accepted'::public.connection_status else 'declined' end;
end;
$$;
revoke all on function public.respond_connection(uuid, boolean) from public, anon;
grant execute on function public.respond_connection(uuid, boolean) to authenticated;

-- My connections and pending requests (declined ones are not listed).
create or replace function public.my_connections()
returns table (
  connection_id uuid,
  user_id       uuid,
  display_name  text,
  avatar_path   text,
  account_type  public.account_type,
  status        public.connection_status,
  direction     text,
  created_at    timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select fc.id, p.id, p.display_name, p.avatar_path, p.account_type, fc.status,
         case when fc.requester_id = auth.uid() then 'sent' else 'received' end,
         coalesce(fc.responded_at, fc.created_at)
  from public.friend_connections fc
  join public.profiles p
    on p.id = case when fc.requester_id = auth.uid() then fc.addressee_id else fc.requester_id end
  where (fc.requester_id = auth.uid() or addressee_id = auth.uid())
    and (fc.status in ('accepted', 'pending'))
    and not private.is_blocked_between(fc.requester_id, fc.addressee_id)
  order by fc.status desc, coalesce(fc.responded_at, fc.created_at) desc;
$$;
revoke all on function public.my_connections() from public, anon;
grant execute on function public.my_connections() to authenticated;

-- -----------------------------------------------------------------------------
-- Shares
-- -----------------------------------------------------------------------------
create type public.post_share_channel as enum ('in_app', 'external');

create table public.post_shares (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null references public.posts (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  sharer_id     uuid not null references public.profiles (id) on delete cascade,
  recipient_id  uuid references public.profiles (id) on delete cascade,
  channel       public.post_share_channel not null,
  created_at    timestamptz not null default now(),
  constraint post_shares_recipient_matches_channel check ((channel = 'in_app') = (recipient_id is not null))
);
create unique index post_shares_once_per_recipient on public.post_shares (post_id, sharer_id, recipient_id)
  where recipient_id is not null;
create index post_shares_sharer_idx on public.post_shares (sharer_id, created_at desc);
create index post_shares_recipient_idx on public.post_shares (recipient_id, created_at desc);
create index post_shares_university_idx on public.post_shares (university_id);

alter table public.post_shares enable row level security;
revoke all on public.post_shares from anon;
revoke insert, update, delete on public.post_shares from authenticated;
create policy "Members see shares they sent or received"
  on public.post_shares for select to authenticated
  using (sharer_id = (select auth.uid()) or recipient_id = (select auth.uid()));

-- Share a post. No recipients = shared outside the app (share sheet).
-- Recipients must be accepted Friend Finder connections who can see the post.
-- Returns how many shares were recorded.
create or replace function public.share_post(p_post_id uuid, p_recipient_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.posts;
  v_name text;
  v_recipient uuid;
  v_count integer := 0;
begin
  select * into v_post from public.posts where id = p_post_id;
  if v_uid is null or not found or not private.can_view_post(p_post_id)
     or not private.has_permission('posts.interact', v_post.university_id) then
    raise exception 'You can''t share this post' using errcode = '42501';
  end if;

  if p_recipient_ids is null or cardinality(p_recipient_ids) = 0 then
    if (select count(*) from public.post_shares s
        where s.sharer_id = v_uid and s.channel = 'external' and s.created_at > now() - interval '1 day') >= 50 then
      raise exception 'You can share up to 50 posts a day' using errcode = '54000';
    end if;
    insert into public.post_shares (post_id, university_id, sharer_id, channel)
    values (p_post_id, v_post.university_id, v_uid, 'external');
    update public.posts set share_count = share_count + 1 where id = p_post_id;
    return 1;
  end if;

  if cardinality(p_recipient_ids) > 10 then
    raise exception 'Share with up to 10 people at a time' using errcode = '22023';
  end if;
  if (select count(*) from public.post_shares s
      where s.sharer_id = v_uid and s.channel = 'in_app' and s.created_at > now() - interval '1 day')
     + cardinality(p_recipient_ids) > 30 then
    raise exception 'You can share with up to 30 people a day' using errcode = '54000';
  end if;
  select display_name into v_name from public.profiles where id = v_uid;

  foreach v_recipient in array (select array_agg(distinct x) from unnest(p_recipient_ids) x) loop
    if not exists (
         select 1 from public.friend_connections fc
         where fc.status = 'accepted'
           and ((fc.requester_id = v_uid and fc.addressee_id = v_recipient)
                or (fc.requester_id = v_recipient and fc.addressee_id = v_uid)))
       or private.is_blocked_between(v_uid, v_recipient)
       or not private.user_can_view_post(v_recipient, p_post_id) then
      raise exception 'You can only share with your Friend Finder connections who can see this post'
        using errcode = '42501';
    end if;
    insert into public.post_shares (post_id, university_id, sharer_id, recipient_id, channel)
    values (p_post_id, v_post.university_id, v_uid, v_recipient, 'in_app')
    on conflict do nothing;
    if found then
      v_count := v_count + 1;
      perform private.notify(v_recipient, 'shared_posts',
        format('%s shared a post with you', coalesce(nullif(v_name, ''), 'A classmate')),
        left(v_post.body, 140),
        jsonb_build_object('route', '/posts/' || p_post_id::text));
    end if;
  end loop;
  update public.posts set share_count = share_count + v_count where id = p_post_id;
  return v_count;
end;
$$;
revoke all on function public.share_post(uuid, uuid[]) from public, anon;
grant execute on function public.share_post(uuid, uuid[]) to authenticated;

-- -----------------------------------------------------------------------------
-- Reports and moderation
-- -----------------------------------------------------------------------------
create type public.report_reason as enum (
  'spam', 'harassment', 'hate', 'violence', 'sexual_content', 'self_harm',
  'misinformation', 'impersonation', 'other'
);
create type public.report_status as enum ('open', 'actioned', 'dismissed');

create table public.content_reports (
  id               uuid primary key default gen_random_uuid(),
  university_id    uuid not null references public.universities (id) on delete cascade,
  reporter_id      uuid references public.profiles (id) on delete set null,
  target_kind      text not null check (target_kind in ('post', 'user')),
  post_id          uuid references public.posts (id) on delete set null,
  reported_user_id uuid references public.profiles (id) on delete cascade,
  post_excerpt     text check (char_length(post_excerpt) <= 300),
  reason           public.report_reason not null,
  details          text not null default '' check (char_length(details) <= 500),
  status           public.report_status not null default 'open',
  resolution_note  text check (char_length(resolution_note) <= 500),
  reviewed_by      uuid references public.profiles (id) on delete set null,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  constraint content_reports_target check (
    (target_kind = 'post' and (post_id is not null or status <> 'open'))
    or (target_kind = 'user' and reported_user_id is not null)),
  constraint content_reports_review check ((status = 'open') = (reviewed_at is null))
);
create unique index content_reports_one_open_post on public.content_reports (reporter_id, post_id)
  where status = 'open' and target_kind = 'post';
create unique index content_reports_one_open_user on public.content_reports (reporter_id, reported_user_id)
  where status = 'open' and target_kind = 'user';
create index content_reports_queue_idx on public.content_reports (university_id, status, created_at);
create index content_reports_post_idx on public.content_reports (post_id);
create index content_reports_user_idx on public.content_reports (reported_user_id);
create index content_reports_reporter_idx on public.content_reports (reporter_id, created_at desc);
create index content_reports_reviewer_idx on public.content_reports (reviewed_by);

alter table public.content_reports enable row level security;
revoke all on public.content_reports from anon;
revoke insert, update, delete on public.content_reports from authenticated;

create or replace function private.can_moderate_reports(p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('posts.moderate', p_university_id)
      or private.has_permission('moderation.manage', p_university_id);
$$;
revoke all on function private.can_moderate_reports(uuid) from public;
grant execute on function private.can_moderate_reports(uuid) to authenticated;

-- Deleting a post (by its author, a manager or a moderator) closes its open reports.
create or replace function private.close_reports_on_post_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.content_reports
     set status = 'actioned', resolution_note = coalesce(resolution_note, 'The post was deleted.'),
         reviewed_at = now()
   where post_id = old.id and status = 'open';
  return old;
end;
$$;
revoke all on function private.close_reports_on_post_delete() from public;

create trigger posts_close_reports
  before delete on public.posts
  for each row execute function private.close_reports_on_post_delete();

create policy "Reporters see their own reports"
  on public.content_reports for select to authenticated
  using (reporter_id = (select auth.uid()));
create policy "Moderators see reports at their university"
  on public.content_reports for select to authenticated
  using ((select private.can_moderate_reports(university_id)));

-- Report a post (p_post_id) or a member (p_user_id). 3+ open reports from
-- different members put a post under review.
create or replace function public.report_content(
  p_reason public.report_reason,
  p_post_id uuid default null,
  p_user_id uuid default null,
  p_details text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_university uuid := private.current_university_id();
  v_post public.posts;
  v_id uuid;
  v_details text := btrim(coalesce(p_details, ''));
begin
  if v_uid is null or not private.has_permission('reports.create', v_university) then
    raise exception 'Only verified members can report' using errcode = '42501';
  end if;
  if (p_post_id is null) = (p_user_id is null) then
    raise exception 'Report either a post or a member' using errcode = '22023';
  end if;
  if char_length(v_details) > 500 then
    raise exception 'Keep details under 500 characters' using errcode = '22023';
  end if;
  if p_reason = 'other' and v_details = '' then
    raise exception 'Tell us what''s wrong' using errcode = '22023';
  end if;
  if (select count(*) from public.content_reports r
      where r.reporter_id = v_uid and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'You can send up to 20 reports a day' using errcode = '54000';
  end if;

  if p_post_id is not null then
    select * into v_post from public.posts where id = p_post_id;
    if not found or not private.can_view_post(p_post_id) then
      raise exception 'Post not found' using errcode = 'P0002';
    end if;
    if v_post.author_id = v_uid then
      raise exception 'You can''t report your own post' using errcode = '22023';
    end if;
    if exists (select 1 from public.content_reports r
               where r.reporter_id = v_uid and r.post_id = p_post_id and r.status = 'open') then
      raise exception 'You already reported this post' using errcode = '23505';
    end if;
    insert into public.content_reports (university_id, reporter_id, target_kind, post_id,
                                        reported_user_id, post_excerpt, reason, details)
    values (v_post.university_id, v_uid, 'post', p_post_id, v_post.author_id,
            left(v_post.body, 300), p_reason, v_details)
    returning id into v_id;
    if v_post.under_review_at is null and (
         select count(distinct r.reporter_id) from public.content_reports r
         where r.post_id = p_post_id and r.status = 'open') >= 3 then
      update public.posts set under_review_at = now() where id = p_post_id;
      perform private.write_audit(v_post.university_id, 'post.under_review', 'posts', p_post_id::text,
        jsonb_build_object('author_id', v_post.author_id));
    end if;
  else
    if p_user_id = v_uid then
      raise exception 'You can''t report yourself' using errcode = '22023';
    end if;
    if not exists (select 1 from public.profiles p
                   where p.id = p_user_id and p.university_id = v_university) then
      raise exception 'Member not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.content_reports r
               where r.reporter_id = v_uid and r.reported_user_id = p_user_id
                 and r.target_kind = 'user' and r.status = 'open') then
      raise exception 'You already reported this member' using errcode = '23505';
    end if;
    insert into public.content_reports (university_id, reporter_id, target_kind, reported_user_id,
                                        reason, details)
    values (v_university, v_uid, 'user', p_user_id, p_reason, v_details)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.report_content(public.report_reason, uuid, uuid, text) from public, anon;
grant execute on function public.report_content(public.report_reason, uuid, uuid, text) to authenticated;

-- Moderation queue: open reports grouped by target. Reporter identities are
-- not shown to moderators (only how many members reported).
create or replace function public.list_open_reports()
returns table (
  target_kind        text,
  post_id            uuid,
  reported_user_id   uuid,
  reported_user_name text,
  post_excerpt       text,
  post_under_review  boolean,
  reasons            public.report_reason[],
  details            text[],
  report_count       integer,
  first_reported_at  timestamptz,
  report_ids         uuid[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_university uuid := private.current_university_id();
begin
  if not private.can_moderate_reports(v_university) then
    raise exception 'Only moderators can see reports' using errcode = '42501';
  end if;
  return query
  select r.target_kind,
         r.post_id,
         r.reported_user_id,
         max(p.display_name),
         max(coalesce(po.body, r.post_excerpt)),
         bool_or(po.under_review_at is not null),
         array_agg(distinct r.reason),
         array_remove(array_agg(nullif(r.details, '') order by r.created_at), null),
         count(*)::integer,
         min(r.created_at),
         array_agg(r.id order by r.created_at)
  from public.content_reports r
  left join public.profiles p on p.id = r.reported_user_id
  left join public.posts po on po.id = r.post_id
  where r.university_id = v_university and r.status = 'open'
  group by r.target_kind, r.post_id, r.reported_user_id
  order by bool_or(po.under_review_at is not null) desc, count(*) desc, min(r.created_at);
end;
$$;
revoke all on function public.list_open_reports() from public, anon;
grant execute on function public.list_open_reports() to authenticated;

-- Decide on a report (applies to every open report on the same target).
--   remove_post: delete the post, notify its author with the note (required).
--   dismiss:     no violation; a post under review becomes visible again.
--   resolve:     member reports: action was taken elsewhere (note required).
create or replace function public.resolve_report(p_report_id uuid, p_action text, p_note text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_report public.content_reports;
  v_post public.posts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ids uuid[];
  v_reporters uuid[];
  v_reporter uuid;
begin
  select * into v_report from public.content_reports where id = p_report_id for update;
  if not found or not private.can_moderate_reports(v_report.university_id) then
    raise exception 'Only moderators can review reports' using errcode = '42501';
  end if;
  if v_report.status <> 'open' then
    raise exception 'This report was already reviewed' using errcode = '23514';
  end if;
  if p_action not in ('remove_post', 'dismiss', 'resolve') then
    raise exception 'Unknown action' using errcode = '22023';
  end if;
  if p_action in ('remove_post', 'resolve') and v_note is null then
    raise exception 'Add a note explaining the decision' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  if p_action = 'remove_post' and (v_report.target_kind <> 'post' or v_report.post_id is null) then
    raise exception 'Only post reports can remove a post' using errcode = '22023';
  end if;
  if p_action = 'resolve' and v_report.target_kind <> 'user' then
    raise exception 'Use remove or dismiss for post reports' using errcode = '22023';
  end if;

  select array_agg(r.id), array_agg(distinct r.reporter_id) filter (where r.reporter_id is not null)
    into v_ids, v_reporters
  from public.content_reports r
  where r.university_id = v_report.university_id and r.status = 'open'
    and r.target_kind = v_report.target_kind
    and (case when v_report.target_kind = 'post' then r.post_id = v_report.post_id
              else r.reported_user_id = v_report.reported_user_id end);

  update public.content_reports
     set status = case when p_action = 'dismiss' then 'dismissed'::public.report_status else 'actioned' end,
         resolution_note = v_note, reviewed_by = auth.uid(), reviewed_at = now()
   where id = any (v_ids);

  if v_report.target_kind = 'post' then
    select * into v_post from public.posts where id = v_report.post_id;
    if p_action = 'remove_post' and found then
      delete from public.posts where id = v_post.id;  -- audited by posts_audit_delete
      perform private.notify(v_post.author_id, 'account', 'Your post was removed',
        format('A moderator removed your post: %s', v_note), '{}');
    elsif p_action = 'dismiss' and found and v_post.under_review_at is not null then
      update public.posts set under_review_at = null where id = v_post.id;
    end if;
  end if;

  perform private.write_audit(v_report.university_id, 'report.' || p_action, 'content_reports',
    p_report_id::text,
    jsonb_build_object('report_ids', to_jsonb(v_ids), 'target_kind', v_report.target_kind,
                       'post_id', v_report.post_id, 'reported_user_id', v_report.reported_user_id,
                       'note', v_note));

  foreach v_reporter in array coalesce(v_reporters, '{}') loop
    perform private.notify(v_reporter, 'account', 'Thanks for your report',
      case when p_action = 'dismiss'
           then 'A moderator reviewed it and didn’t find a rule violation.'
           else 'A moderator reviewed it and took action.' end,
      '{}');
  end loop;
  return cardinality(v_ids);
end;
$$;
revoke all on function public.resolve_report(uuid, text, text) from public, anon;
grant execute on function public.resolve_report(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Campus feed (security invoker: posts RLS decides what you can read).
-- Scopes: for_you (ranked), latest, school, organizations, next_door.
-- -----------------------------------------------------------------------------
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
  if p_scope is null or p_scope not in ('for_you', 'latest', 'school', 'organizations', 'next_door') then
    raise exception 'Unknown feed' using errcode = '22023';
  end if;
  if p_scope = 'next_door' and not private.has_permission('community.next_door', v_university) then
    raise exception 'Next Door isn''t available for your account' using errcode = '42501';
  end if;

  return query
  with my_interests as (
    select pi.interest_key, i.category
    from public.profile_interests pi join public.interests i on i.key = pi.interest_key
    where pi.user_id = v_uid
  ),
  candidates as (
    select p.id, p.created_at, p.audience, p.like_count, p.share_count, p.next_door_topic,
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
            when 'school' then p.audience = 'university' and p.next_door_topic is null
            when 'organizations' then p.organization_id is not null and p.next_door_topic is null
            when 'next_door' then p.next_door_topic is not null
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
      c.next_door_topic is not null as next_door,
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
              when s.next_door then 'Next Door'
              else null end
  from scored s
  order by case when p_scope = 'for_you' then s.score end desc nulls last, s.created_at desc, s.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset least(greatest(coalesce(p_offset, 0), 0), 500);
end;
$$;
revoke all on function public.campus_feed(text, integer, integer) from public, anon;
grant execute on function public.campus_feed(text, integer, integer) to authenticated;

-- Which of these posts did I like? (Batch helper for feed pages.)
create or replace function public.my_post_likes(p_post_ids uuid[])
returns setof uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select l.post_id from public.post_likes l
  where l.user_id = auth.uid() and l.post_id = any (p_post_ids);
$$;
revoke all on function public.my_post_likes(uuid[]) from public, anon;
grant execute on function public.my_post_likes(uuid[]) to authenticated;

-- -----------------------------------------------------------------------------
-- Campus search (§33): adds posts to the 2500 search. Posts use the same
-- visibility rule as the feed (can_view_post: audience, Next Door, review
-- state, blocks).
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
  v_query       text := btrim(coalesce(p_query, ''));
  v_pattern     text;
  v_university  uuid := private.current_university_id();
  v_member_evts boolean;
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('posts.view', v_university) then
    raise exception 'Search is available to verified members' using errcode = '42501';
  end if;
  if char_length(v_query) < 2 then
    return;
  end if;
  v_pattern := private.like_pattern(v_query);
  v_member_evts := private.viewer_sees_member_events();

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
      and (e.host_kind = 'university' or v_member_evts or e.created_by = auth.uid())
      and (e.title ilike v_pattern or e.location_name ilike v_pattern or e.host_name ilike v_pattern)
    union all
    select 'organization'::text, o.id, o.name,
           case o.category
             when 'student_organization' then 'Student organization'
             when 'greek_life' then 'Greek life'
             when 'sports_recreation' then 'Sports & recreation'
             when 'arts_culture' then 'Arts & culture'
             when 'academic_professional' then 'Academic & professional'
             when 'service_community' then 'Service & community'
             when 'faith_spiritual' then 'Faith & spiritual'
             when 'entertainment_promoter' then 'Entertainment & promoters'
             when 'business_vendor' then 'Business & vendors'
             when 'campus_office' then 'Campus office'
             else 'Organization' end,
           o.logo_path, 1, null::timestamptz, o.name
    from public.organizations o
    where o.university_id = v_university
      and o.status = 'active'
      and private.has_permission('events.view', v_university)
      and (o.kind = 'university' or v_member_evts)
      and (o.name ilike v_pattern or o.description ilike v_pattern)
    union all
    select 'active_member'::text, p.id, p.display_name,
           coalesce(org.organization_name, 'Active Member'),
           p.avatar_path, 2, null::timestamptz, p.display_name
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
      and not private.is_blocked_between(auth.uid(), p.id)
      and (p.display_name ilike v_pattern
           or p.username::text ilike v_pattern
           or org.organization_name ilike v_pattern)
    union all
    select 'post'::text, po.id,
           left(regexp_replace(po.body, '\s+', ' ', 'g'), 90),
           coalesce(o2.name, au.display_name, 'Post'),
           null::text, 3, null::timestamptz,
           lpad((9999999999 - extract(epoch from po.created_at)::bigint)::text, 12, '0')
    from public.posts po
    left join public.organizations o2 on o2.id = po.organization_id
    left join public.profiles au on au.id = po.author_id
    where po.university_id = v_university
      and po.body ilike v_pattern
      and private.can_view_post(po.id)
  ) r
  order by r.grp, r.sort_time nulls last, r.sort_name, r.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Trigger functions aren't callable directly.
revoke all on function private.guard_post_like() from public;
revoke all on function private.maintain_post_like_count() from public;
revoke all on function private.guard_user_block() from public;
revoke all on function private.guard_friend_finder_settings() from public;
revoke all on function private.friend_finder_group(public.account_type) from public;
