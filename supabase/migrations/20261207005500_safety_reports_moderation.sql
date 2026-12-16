-- 5500: Phase 13 (security / privacy / safety), part 1: one report flow and moderation.
--
-- * Reports now cover posts, members, events and HYPE MAN replies (content_reports). The same
--   20-a-day limit applies to all of them. Yard listings keep their own report flow (spec §40
--   reasons, strikes) in yard_reports.
-- * An event reported by 3 different members is hidden for review (like posts and Yard
--   listings): only its host, moderators and people already going still see it.
-- * Member suspensions: a University Admin can pause a member's account for 1, 3, 7 or 30 days
--   or until lifted, with a reason. While paused the member keeps read access but loses the
--   permissions that let them post, interact, host, manage, list in The Yard or use Friend
--   Finder. Enforced in private.has_permission / user_has_role_permission / my_permissions,
--   so every RLS policy and RPC that checks those permissions refuses them.
-- * moderate_report(): every moderation decision needs a reason (except dismiss), is written
--   to the audit log and tells the reporters the outcome.

-- -----------------------------------------------------------------------------
-- 1. Report targets
-- -----------------------------------------------------------------------------
alter table public.content_reports drop constraint content_reports_target_kind_check;
alter table public.content_reports drop constraint content_reports_target;

alter table public.content_reports
  add column event_id uuid references public.events (id) on delete set null,
  add column hype_man_message_id uuid references public.hype_man_messages (id) on delete set null,
  add column context_excerpt text check (char_length(context_excerpt) <= 300);

comment on column public.content_reports.post_excerpt is
  'Copy of the reported text at report time (post body, event title + description, or HYPE MAN reply), max 300.';
comment on column public.content_reports.context_excerpt is
  'HYPE MAN reply reports: the member''s own question that led to the reply (max 300).';

alter table public.content_reports add constraint content_reports_target_kind_check
  check (target_kind in ('post', 'user', 'event', 'hype_man_reply'));
-- Events and HYPE MAN messages can be deleted while a report is open (the excerpt stays).
alter table public.content_reports add constraint content_reports_target check (
     (target_kind = 'post' and (post_id is not null or status <> 'open'))
  or (target_kind = 'user' and reported_user_id is not null)
  or target_kind in ('event', 'hype_man_reply'));

create unique index content_reports_one_open_event on public.content_reports (reporter_id, event_id)
  where status = 'open' and target_kind = 'event';
create unique index content_reports_one_open_reply on public.content_reports (reporter_id, hype_man_message_id)
  where status = 'open' and target_kind = 'hype_man_reply';
create index content_reports_event_idx on public.content_reports (event_id);
create index content_reports_reply_idx on public.content_reports (hype_man_message_id);

-- Which reports belong to the same thing (one card in the queue, one decision).
create or replace function private.report_target_key(p_report public.content_reports)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_report.target_kind
           when 'post' then 'post:' || coalesce(p_report.post_id::text, p_report.id::text)
           when 'event' then 'event:' || coalesce(p_report.event_id::text, p_report.id::text)
           when 'hype_man_reply' then 'reply:' || coalesce(p_report.hype_man_message_id::text, p_report.id::text)
           else 'user:' || p_report.reported_user_id::text
         end;
$$;
revoke all on function private.report_target_key(public.content_reports) from public;

-- -----------------------------------------------------------------------------
-- 2. Events hidden for review
-- -----------------------------------------------------------------------------
alter table public.events add column under_review_at timestamptz;

-- Only moderation code (security definer, running as the owner) can set or clear it.
create or replace function private.guard_event_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.under_review_at := null;
  elsif new.under_review_at is distinct from old.under_review_at then
    raise exception 'That event field can''t be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_event_review() from public;
create trigger events_guard_review
  before insert or update on public.events
  for each row execute function private.guard_event_review();

-- Deleting an event (drafts by hosts, any event by admins) closes its open reports.
create or replace function private.close_reports_on_event_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.content_reports
     set status = 'actioned', resolution_note = coalesce(resolution_note, 'The event was deleted.'),
         reviewed_at = now()
   where event_id = old.id and status = 'open';
  return old;
end;
$$;
revoke all on function private.close_reports_on_event_delete() from public;
create trigger events_close_reports
  before delete on public.events
  for each row execute function private.close_reports_on_event_delete();

-- -----------------------------------------------------------------------------
-- 3. Member suspensions
-- -----------------------------------------------------------------------------
create table public.member_suspensions (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  reason        text not null check (char_length(btrim(reason)) between 5 and 500),
  ends_at       timestamptz,
  report_id     uuid references public.content_reports (id) on delete set null,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  lifted_at     timestamptz,
  lifted_by     uuid references public.profiles (id) on delete set null,
  lift_note     text check (char_length(lift_note) <= 500),
  constraint member_suspensions_ends_after_start check (ends_at is null or ends_at > created_at),
  constraint member_suspensions_lift check ((lifted_at is null and lifted_by is null and lift_note is null)
                                            or (lifted_at is not null and lift_note is not null))
);
create index member_suspensions_user_idx on public.member_suspensions (user_id) where lifted_at is null;
create index member_suspensions_university_idx on public.member_suspensions (university_id, created_at desc);
create index member_suspensions_created_by_idx on public.member_suspensions (created_by);
create index member_suspensions_lifted_by_idx on public.member_suspensions (lifted_by);
create index member_suspensions_report_idx on public.member_suspensions (report_id);

alter table public.member_suspensions enable row level security;
revoke all on public.member_suspensions from anon;
revoke insert, update, delete on public.member_suspensions from authenticated;
grant select on public.member_suspensions to authenticated;

create or replace function private.can_moderate_members(p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('moderation.manage', p_university_id)
      or private.has_permission('users.manage', p_university_id);
$$;
revoke all on function private.can_moderate_members(uuid) from public;
grant execute on function private.can_moderate_members(uuid) to authenticated;

create policy "Members see their own suspensions; moderators see their university's"
  on public.member_suspensions for select to authenticated
  using (user_id = (select auth.uid()) or (select private.can_moderate_members(university_id)));

create or replace function private.is_suspended(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.member_suspensions s
    where s.user_id = p_user_id and s.university_id = p_university_id
      and s.lifted_at is null and (s.ends_at is null or s.ends_at > now()));
$$;
revoke all on function private.is_suspended(uuid, uuid) from public;
grant execute on function private.is_suspended(uuid, uuid) to authenticated;

-- What a suspension takes away. Reading, registering for and attending events, reporting,
-- HYPE MAN, notifications and account settings (including deletion) keep working.
create or replace function private.suspension_blocks(p_permission text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_permission = any (array[
    'posts.create', 'posts.interact', 'events.create', 'events.manage_own',
    'organizations.manage_own', 'community.friend_finder', 'yard.list', 'announcements.send']);
$$;
revoke all on function private.suspension_blocks(text) from public;
grant execute on function private.suspension_blocks(text) to authenticated;

create or replace function private.has_permission(p_permission text, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and p_university_id is not null
    and (
      exists (
        select 1
        from private.user_roles(auth.uid(), p_university_id) r(role)
        join public.role_permissions rp on rp.role = r.role
        where rp.permission = p_permission
      )
      or exists (
        select 1
        from public.user_permission_grants g
        join public.profiles p on p.id = g.user_id
        where g.user_id = auth.uid()
          and g.university_id = p_university_id
          and g.permission = p_permission
          and g.revoked_at is null
          and (g.expires_at is null or g.expires_at > now())
          and p.university_id = p_university_id
          and p.verification_status = 'verified'
      )
    )
    and not (private.suspension_blocks(p_permission)
             and private.is_suspended(auth.uid(), p_university_id));
$$;

create or replace function private.user_has_role_permission(p_user_id uuid, p_permission text, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.user_roles(p_user_id, p_university_id) r(role)
    join public.role_permissions rp on rp.role = r.role
    where rp.permission = p_permission
  )
  and not (private.suspension_blocks(p_permission)
           and private.is_suspended(p_user_id, p_university_id));
$$;

create or replace function public.my_permissions()
returns table (permission text)
language sql
stable
security definer
set search_path = ''
as $$
  select x.permission from (
    select rp.permission
    from private.user_roles(auth.uid(), private.current_university_id()) r(role)
    join public.role_permissions rp on rp.role = r.role
    union
    select g.permission
    from public.user_permission_grants g
    join public.profiles p on p.id = g.user_id
    where g.user_id = auth.uid()
      and g.university_id = p.university_id
      and p.verification_status = 'verified'
      and g.revoked_at is null
      and (g.expires_at is null or g.expires_at > now())
  ) x
  where not (private.suspension_blocks(x.permission)
             and private.is_suspended(auth.uid(), private.current_university_id()));
$$;

-- Organization officers who are suspended can't manage their organization meanwhile.
create or replace function private.can_manage_org(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_org_id
      and (private.is_university_admin(o.university_id)
           or (private.is_eligible_org_officer(auth.uid(), o.university_id)
               and not private.is_suspended(auth.uid(), o.university_id)
               and exists (select 1 from public.organization_members m
                           where m.organization_id = o.id and m.user_id = auth.uid())))
  );
$$;

-- Suspend a member (internal; callers check permissions).
create or replace function private.suspend_member(
  p_university_id uuid, p_user_id uuid, p_days integer, p_reason text, p_report_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ends timestamptz;
  v_id uuid;
begin
  if p_days is not null and p_days not in (1, 3, 7, 30) then
    raise exception 'Choose 1, 3, 7 or 30 days, or until lifted' using errcode = '22023';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Add a reason (at least 5 characters)' using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason under 500 characters' using errcode = '22023';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You can''t suspend yourself' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id and p.university_id = p_university_id) then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if private.is_university_admin_user(p_user_id, p_university_id) then
    raise exception 'University Admins can''t be suspended. Remove their admin role first.' using errcode = '42501';
  end if;
  if private.is_suspended(p_user_id, p_university_id) then
    raise exception 'This member is already suspended' using errcode = '23505';
  end if;
  v_ends := case when p_days is null then null else now() + make_interval(days => p_days) end;
  insert into public.member_suspensions (university_id, user_id, reason, ends_at, report_id, created_by)
  values (p_university_id, p_user_id, v_reason, v_ends, p_report_id, auth.uid())
  returning id into v_id;
  perform private.write_audit(p_university_id, 'member.suspended', 'member_suspensions', v_id::text,
    jsonb_build_object('user_id', p_user_id, 'days', p_days, 'ends_at', v_ends, 'reason', v_reason,
                       'report_id', p_report_id));
  perform private.notify(p_user_id, 'account', 'Your account is paused',
    case when v_ends is null
         then format('A University Admin paused posting, hosting and other activity on your account until further notice. Reason: %s', v_reason)
         else format('A University Admin paused posting, hosting and other activity on your account for %s day%s. Reason: %s',
                     p_days, case when p_days = 1 then '' else 's' end, v_reason) end,
    jsonb_build_object('suspension_id', v_id));
  return v_id;
end;
$$;
revoke all on function private.suspend_member(uuid, uuid, integer, text, uuid) from public;

create or replace function public.moderation_suspend_member(p_user_id uuid, p_days integer, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if auth.uid() is null or not private.can_moderate_members(v_university) then
    raise exception 'Only University Admins can suspend members' using errcode = '42501';
  end if;
  return private.suspend_member(v_university, p_user_id, p_days, p_reason, null);
end;
$$;
revoke all on function public.moderation_suspend_member(uuid, integer, text) from public, anon;
grant execute on function public.moderation_suspend_member(uuid, integer, text) to authenticated;

create or replace function public.moderation_lift_suspension(p_suspension_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.member_suspensions;
  v_note text := btrim(coalesce(p_note, ''));
begin
  select * into v_row from public.member_suspensions where id = p_suspension_id for update;
  if not found or not private.can_moderate_members(v_row.university_id) then
    raise exception 'Suspension not found' using errcode = 'P0002';
  end if;
  if v_row.lifted_at is not null or (v_row.ends_at is not null and v_row.ends_at <= now()) then
    raise exception 'This suspension already ended' using errcode = '23514';
  end if;
  if char_length(v_note) < 5 or char_length(v_note) > 500 then
    raise exception 'Add a note (5 to 500 characters)' using errcode = '22023';
  end if;
  update public.member_suspensions
     set lifted_at = now(), lifted_by = auth.uid(), lift_note = v_note
   where id = p_suspension_id;
  perform private.write_audit(v_row.university_id, 'member.suspension_lifted', 'member_suspensions',
    p_suspension_id::text, jsonb_build_object('user_id', v_row.user_id, 'note', v_note));
  perform private.notify(v_row.user_id, 'account', 'Your account is back to normal',
    'A University Admin lifted the pause on your account.', jsonb_build_object('suspension_id', p_suspension_id));
end;
$$;
revoke all on function public.moderation_lift_suspension(uuid, text) from public, anon;
grant execute on function public.moderation_lift_suspension(uuid, text) to authenticated;

create or replace function public.moderation_suspensions(p_include_ended boolean default false)
returns table (
  id uuid, user_id uuid, display_name text, account_type public.account_type, reason text,
  ends_at timestamptz, created_at timestamptz, created_by_name text, lifted_at timestamptz,
  lift_note text, active boolean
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
  if not private.can_moderate_members(v_university) then
    raise exception 'Only University Admins can see suspensions' using errcode = '42501';
  end if;
  return query
  select s.id, s.user_id, p.display_name, p.account_type, s.reason, s.ends_at, s.created_at,
         c.display_name, s.lifted_at, s.lift_note,
         s.lifted_at is null and (s.ends_at is null or s.ends_at > now())
  from public.member_suspensions s
  join public.profiles p on p.id = s.user_id
  left join public.profiles c on c.id = s.created_by
  where s.university_id = v_university
    and (p_include_ended or (s.lifted_at is null and (s.ends_at is null or s.ends_at > now())))
  order by (s.lifted_at is null and (s.ends_at is null or s.ends_at > now())) desc, s.created_at desc
  limit 200;
end;
$$;
revoke all on function public.moderation_suspensions(boolean) from public, anon;
grant execute on function public.moderation_suspensions(boolean) to authenticated;

-- The member's own standing, for the notice on Profile and Privacy & safety.
create or replace function public.my_account_standing()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'suspended', s.id is not null,
    'reason', s.reason,
    'ends_at', s.ends_at,
    'since', s.created_at,
    'yard_restricted', private.yard_is_restricted(auth.uid(), private.current_university_id()))
  from (select 1) one
  left join lateral (
    select * from public.member_suspensions m
    where m.user_id = auth.uid() and m.university_id = private.current_university_id()
      and m.lifted_at is null and (m.ends_at is null or m.ends_at > now())
    order by m.created_at desc limit 1) s on true;
$$;
revoke all on function public.my_account_standing() from public, anon;
grant execute on function public.my_account_standing() to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Reporting: posts, members, events and HYPE MAN replies
-- -----------------------------------------------------------------------------
drop function public.report_content(public.report_reason, uuid, uuid, text);

create or replace function public.report_content(
  p_reason public.report_reason,
  p_post_id uuid default null,
  p_user_id uuid default null,
  p_details text default '',
  p_event_id uuid default null,
  p_hype_man_message_id uuid default null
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
  v_event public.events;
  v_msg public.hype_man_messages;
  v_question text;
  v_id uuid;
  v_details text := btrim(coalesce(p_details, ''));
begin
  if v_uid is null or not private.has_permission('reports.create', v_university) then
    raise exception 'Only verified members can report' using errcode = '42501';
  end if;
  if num_nonnulls(p_post_id, p_user_id, p_event_id, p_hype_man_message_id) <> 1 then
    raise exception 'Report one post, member, event or HYPE MAN reply' using errcode = '22023';
  end if;
  if char_length(v_details) > 500 then
    raise exception 'Keep details under 500 characters' using errcode = '22023';
  end if;
  if p_reason = 'other' and v_details = '' then
    raise exception 'Tell us what''s wrong' using errcode = '22023';
  end if;
  -- One advisory lock per member so the daily count can't be raced.
  perform pg_advisory_xact_lock(hashtextextended('reports:' || v_uid::text, 0));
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

  elsif p_event_id is not null then
    select * into v_event from public.events where id = p_event_id;
    if not found or v_event.university_id <> v_university or v_event.status = 'draft'
       or not (v_event.host_kind = 'university' or private.viewer_sees_member_events())
       or (v_event.under_review_at is not null and not exists (
             select 1 from public.event_registrations er
             where er.event_id = p_event_id and er.user_id = v_uid))
       or (v_event.host_kind = 'member' and private.is_blocked_between(v_uid, v_event.created_by)) then
      raise exception 'Event not found' using errcode = 'P0002';
    end if;
    if v_event.created_by = v_uid
       or (v_event.organization_id is not null and private.can_manage_org(v_event.organization_id)) then
      raise exception 'You can''t report your own event' using errcode = '22023';
    end if;
    if exists (select 1 from public.content_reports r
               where r.reporter_id = v_uid and r.event_id = p_event_id and r.status = 'open') then
      raise exception 'You already reported this event' using errcode = '23505';
    end if;
    insert into public.content_reports (university_id, reporter_id, target_kind, event_id,
                                        reported_user_id, post_excerpt, reason, details)
    values (v_event.university_id, v_uid, 'event', p_event_id, v_event.created_by,
            left(v_event.title || ' — ' || coalesce(v_event.description, ''), 300), p_reason, v_details)
    returning id into v_id;
    if v_event.under_review_at is null and v_event.status = 'published' and v_event.ends_at > now() and (
         select count(distinct r.reporter_id) from public.content_reports r
         where r.event_id = p_event_id and r.status = 'open') >= 3 then
      update public.events set under_review_at = now() where id = p_event_id;
      perform private.write_audit(v_event.university_id, 'event.under_review', 'events', p_event_id::text,
        jsonb_build_object('created_by', v_event.created_by));
      if v_event.created_by is not null then
        perform private.notify(v_event.created_by, 'event_changes', 'Your event is being reviewed',
          format('"%s" is hidden from new people while a University Admin looks at reports about it. People already going still see it.',
                 v_event.title),
          jsonb_build_object('event_id', p_event_id));
      end if;
    end if;

  elsif p_hype_man_message_id is not null then
    select * into v_msg from public.hype_man_messages where id = p_hype_man_message_id;
    if not found or v_msg.user_id <> v_uid or v_msg.role <> 'assistant' then
      raise exception 'Reply not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.content_reports r
               where r.reporter_id = v_uid and r.hype_man_message_id = p_hype_man_message_id
                 and r.status = 'open') then
      raise exception 'You already reported this reply' using errcode = '23505';
    end if;
    select m.content into v_question from public.hype_man_messages m
    where m.conversation_id = v_msg.conversation_id and m.role = 'user' and m.created_at <= v_msg.created_at
    order by m.created_at desc limit 1;
    insert into public.content_reports (university_id, reporter_id, target_kind, hype_man_message_id,
                                        post_excerpt, context_excerpt, reason, details)
    values (v_university, v_uid, 'hype_man_reply', p_hype_man_message_id,
            left(v_msg.content, 300), left(v_question, 300), p_reason, v_details)
    returning id into v_id;
    update public.hype_man_requests
       set flags = array_append(flags, 'reported')
     where id = v_msg.request_id and not ('reported' = any (flags));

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
revoke all on function public.report_content(public.report_reason, uuid, uuid, text, uuid, uuid) from public, anon;
grant execute on function public.report_content(public.report_reason, uuid, uuid, text, uuid, uuid) to authenticated;

-- Moderation queue: open reports grouped by what was reported. Reporter identities are never
-- shown (only how many members reported). Repeat-offender signal: how many reports about the
-- same member were acted on in the last 90 days, and whether they're suspended now.
drop function public.list_open_reports();
create or replace function public.list_open_reports()
returns table (
  target_kind         text,
  post_id             uuid,
  event_id            uuid,
  hype_man_message_id uuid,
  reported_user_id    uuid,
  reported_user_name  text,
  post_excerpt        text,
  context_excerpt     text,
  event_title         text,
  event_starts_at     timestamptz,
  event_status        public.event_status,
  post_under_review   boolean,
  reasons             public.report_reason[],
  details             text[],
  report_count        integer,
  first_reported_at   timestamptz,
  report_ids          uuid[],
  prior_actions_90d   integer,
  reported_user_suspended boolean,
  reported_user_is_admin  boolean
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
  with opened as (
    select r.*, private.report_target_key(r) as k
    from public.content_reports r
    where r.university_id = v_university and r.status = 'open'
  ), grouped as (
    select o.k,
           min(o.target_kind) as target_kind,
           (array_agg(o.post_id) filter (where o.post_id is not null))[1] as post_id,
           (array_agg(o.event_id) filter (where o.event_id is not null))[1] as event_id,
           (array_agg(o.hype_man_message_id) filter (where o.hype_man_message_id is not null))[1] as hype_man_message_id,
           (array_agg(o.reported_user_id) filter (where o.reported_user_id is not null))[1] as reported_user_id,
           (array_agg(o.post_excerpt order by o.created_at desc) filter (where o.post_excerpt is not null))[1] as post_excerpt,
           (array_agg(o.context_excerpt order by o.created_at desc) filter (where o.context_excerpt is not null))[1] as context_excerpt,
           array_agg(distinct o.reason) as reasons,
           array_remove(array_agg(nullif(o.details, '') order by o.created_at), null) as details,
           count(*)::integer as report_count,
           min(o.created_at) as first_reported_at,
           array_agg(o.id order by o.created_at) as report_ids
    from opened o
    group by o.k
  )
  select g.target_kind, g.post_id, g.event_id, g.hype_man_message_id, g.reported_user_id,
         p.display_name,
         coalesce(po.body, g.post_excerpt),
         g.context_excerpt,
         e.title, e.starts_at, e.status,
         (po.under_review_at is not null or e.under_review_at is not null),
         g.reasons, g.details, g.report_count, g.first_reported_at, g.report_ids,
         (select count(distinct private.report_target_key(x))::integer from public.content_reports x
          where g.reported_user_id is not null and x.reported_user_id = g.reported_user_id
            and x.university_id = v_university and x.status = 'actioned'
            and x.reviewed_at > now() - interval '90 days'),
         coalesce(private.is_suspended(g.reported_user_id, v_university), false),
         coalesce(private.is_university_admin_user(g.reported_user_id, v_university), false)
  from grouped g
  left join public.profiles p on p.id = g.reported_user_id
  left join public.posts po on po.id = g.post_id
  left join public.events e on e.id = g.event_id
  order by (po.under_review_at is not null or e.under_review_at is not null) desc,
           g.report_count desc, g.first_reported_at;
end;
$$;
revoke all on function public.list_open_reports() from public, anon;
grant execute on function public.list_open_reports() to authenticated;

-- One decision for every open report about the same thing.
--   dismiss:      no violation; a post or event hidden for review becomes visible again.
--   remove_post:  delete the post, tell the author why (posts).
--   cancel_event: cancel the event, tell the host why; people going get the usual
--                 cancellation notice (events).
--   warn:         send the member a warning with the note (members, posts, events).
--   resolve:      action was taken another way / HYPE MAN feedback recorded (members, replies).
-- p_suspend_days (members, posts, events; not with dismiss): also suspend the reported member
-- for 1, 3, 7 or 30 days, or 0 for until lifted. Every action except dismiss needs a note.
create or replace function public.moderate_report(
  p_report_id uuid, p_action text, p_note text default null, p_suspend_days integer default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_report public.content_reports;
  v_post public.posts;
  v_event public.events;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_key text;
  v_ids uuid[];
  v_reporters uuid[];
  v_reporter uuid;
  v_suspension uuid;
begin
  select * into v_report from public.content_reports where id = p_report_id for update;
  if not found or not private.can_moderate_reports(v_report.university_id) then
    raise exception 'Only moderators can review reports' using errcode = '42501';
  end if;
  if v_report.status <> 'open' then
    raise exception 'This report was already reviewed' using errcode = '23514';
  end if;
  if p_action not in ('dismiss', 'remove_post', 'cancel_event', 'warn', 'resolve') then
    raise exception 'Unknown action' using errcode = '22023';
  end if;
  if p_action <> 'dismiss' and v_note is null then
    raise exception 'Add a note explaining the decision' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  if p_action = 'remove_post' and (v_report.target_kind <> 'post' or v_report.post_id is null) then
    raise exception 'Only post reports can remove a post' using errcode = '22023';
  end if;
  if p_action = 'cancel_event' and (v_report.target_kind <> 'event' or v_report.event_id is null) then
    raise exception 'Only event reports can cancel an event' using errcode = '22023';
  end if;
  if p_action = 'resolve' and v_report.target_kind not in ('user', 'hype_man_reply') then
    raise exception 'Use remove, cancel, warn or dismiss for this report' using errcode = '22023';
  end if;
  if p_action = 'warn' and (v_report.target_kind = 'hype_man_reply' or v_report.reported_user_id is null) then
    raise exception 'There''s no member to warn for this report' using errcode = '22023';
  end if;
  if p_suspend_days is not null then
    if p_action = 'dismiss' or v_report.reported_user_id is null then
      raise exception 'Suspensions go with a decision about a member' using errcode = '22023';
    end if;
    if p_suspend_days not in (0, 1, 3, 7, 30) then
      raise exception 'Choose 1, 3, 7 or 30 days, or until lifted' using errcode = '22023';
    end if;
  end if;

  v_key := private.report_target_key(v_report);
  select array_agg(r.id), array_agg(distinct r.reporter_id) filter (where r.reporter_id is not null)
    into v_ids, v_reporters
  from public.content_reports r
  where r.university_id = v_report.university_id and r.status = 'open'
    and private.report_target_key(r) = v_key;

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
    elsif p_action <> 'remove_post' and found and v_post.under_review_at is not null then
      update public.posts set under_review_at = null where id = v_post.id;
    end if;
  elsif v_report.target_kind = 'event' then
    select * into v_event from public.events where id = v_report.event_id for update;
    if found and p_action = 'cancel_event' then
      if v_event.status = 'published' and v_event.ends_at > now() then
        update public.events
           set status = 'cancelled', cancelled_at = now(),
               cancellation_reason = left('Cancelled by a University Admin: ' || v_note, 500)
         where id = v_event.id;
      end if;
      if v_event.created_by is not null then
        perform private.notify(v_event.created_by, 'account', 'Your event was cancelled',
          format('A University Admin cancelled "%s": %s', v_event.title, v_note),
          jsonb_build_object('event_id', v_event.id));
      end if;
    elsif found and v_event.under_review_at is not null then
      update public.events set under_review_at = null where id = v_event.id;
    end if;
  end if;

  if p_action = 'warn' then
    perform private.notify(v_report.reported_user_id, 'account', 'A warning from your University Admin',
      format('%s Please follow the community rules. Repeated problems can pause your account.', v_note), '{}');
  end if;

  if p_suspend_days is not null then
    v_suspension := private.suspend_member(v_report.university_id, v_report.reported_user_id,
                                           nullif(p_suspend_days, 0), v_note, p_report_id);
  end if;

  perform private.write_audit(v_report.university_id, 'report.' || p_action, 'content_reports',
    p_report_id::text,
    jsonb_build_object('report_ids', to_jsonb(v_ids), 'target_kind', v_report.target_kind,
                       'post_id', v_report.post_id, 'event_id', v_report.event_id,
                       'hype_man_message_id', v_report.hype_man_message_id,
                       'reported_user_id', v_report.reported_user_id, 'note', v_note,
                       'suspension_id', v_suspension, 'suspend_days', p_suspend_days));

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
revoke all on function public.moderate_report(uuid, text, text, integer) from public, anon;
grant execute on function public.moderate_report(uuid, text, text, integer) to authenticated;

-- Older app builds keep working: the Phase 7 entry point is now a thin wrapper.
create or replace function public.resolve_report(p_report_id uuid, p_action text, p_note text default null)
returns integer
language sql
security definer
set search_path = ''
as $$
  select public.moderate_report(p_report_id, p_action, p_note, null);
$$;
revoke all on function public.resolve_report(uuid, text, text) from public, anon;
grant execute on function public.resolve_report(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. HYPE MAN safety flags (input / output moderation results from the Edge Function)
-- -----------------------------------------------------------------------------
drop function public.hype_man_finish_turn(uuid, text, text, jsonb, text, text, integer, integer, integer, text);
create or replace function public.hype_man_finish_turn(
  p_request_id uuid, p_status text, p_content text default null, p_answer jsonb default null,
  p_provider text default null, p_model text default null, p_tool_calls integer default null,
  p_input_tokens integer default null, p_output_tokens integer default null,
  p_error_code text default null, p_flags text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req     public.hype_man_requests;
  v_message public.hype_man_messages;
  v_flags   text[];
begin
  if p_status not in ('answered', 'failed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  select * into v_req from public.hype_man_requests where id = p_request_id for update;
  if v_req.id is null or v_req.status <> 'pending' then
    raise exception 'Request not found or already finished' using errcode = 'P0002';
  end if;
  if p_status = 'answered' and (v_req.conversation_id is null or nullif(btrim(p_content), '') is null) then
    raise exception 'An answer needs text and an open conversation' using errcode = '22023';
  end if;
  -- Only short machine flags (e.g. safety_refusal:self_harm), never free text.
  select coalesce(array_agg(distinct left(f, 60)), '{}') into v_flags
  from unnest(coalesce(v_req.flags, '{}') || coalesce(p_flags, '{}')) f
  where f ~ '^[a-z0-9_:.-]{1,60}$';

  update public.hype_man_requests
     set status = p_status, provider = p_provider, model = left(p_model, 100),
         tool_calls = p_tool_calls, input_tokens = p_input_tokens, output_tokens = p_output_tokens,
         error_code = left(p_error_code, 60), completed_at = now(), flags = v_flags
   where id = p_request_id;

  if p_status = 'answered' then
    insert into public.hype_man_messages (conversation_id, user_id, role, content, answer, request_id)
    values (v_req.conversation_id, v_req.user_id, 'assistant', left(btrim(p_content), 4000), p_answer, p_request_id)
    returning * into v_message;
    update public.hype_man_conversations set updated_at = now() where id = v_req.conversation_id;
    return jsonb_build_object('message_id', v_message.id, 'created_at', v_message.created_at);
  end if;
  return jsonb_build_object('message_id', null);
end;
$$;
revoke all on function public.hype_man_finish_turn(uuid, text, text, jsonb, text, text, integer, integer, integer, text, text[]) from public, anon, authenticated;
grant execute on function public.hype_man_finish_turn(uuid, text, text, jsonb, text, text, integer, integer, integer, text, text[]) to service_role;
