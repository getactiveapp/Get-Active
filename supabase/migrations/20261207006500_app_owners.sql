-- =============================================================================
-- 6500: Owner role for Get Active founders.
--
-- Founders who are no longer students and do not hold a university employee
-- email need full access across the app, including every University Admin
-- capability. Like university_admins, Owner is a separate role (not a public
-- sign-up account type) so no user can ever grant themselves Owner.
--
-- Safe assignment paths:
--   1. Bootstrap / operator SQL (service_role or SQL Editor only, never
--      callable by authenticated or anon):
--        select private.grant_app_owner_by_email('founder@example.com', 'Founder');
--        select private.revoke_app_owner_by_email('founder@example.com', 'Reason');
--   2. In-app Owner-to-Owner management (only an existing active Owner can
--      promote a co-founder or step down when another Owner remains):
--        public.owner_set_app_owner(p_user_id, p_make, p_reason)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Platform-level Owners table (no direct client writes)
-- -----------------------------------------------------------------------------
create table public.app_owners (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  granted_by  uuid references public.profiles (id) on delete set null,
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  revoked_by  uuid references public.profiles (id) on delete set null,
  reason      text check (reason is null or char_length(reason) <= 300)
);

comment on table public.app_owners is
  'Platform-level Get Active Owners (founders). Grants full access across the app '
  'including all University Admin capabilities without requiring a school employee email.';

create unique index app_owners_active_key
  on public.app_owners (user_id)
  where revoked_at is null;
create index app_owners_user_idx on public.app_owners (user_id);
create index app_owners_granted_by_idx on public.app_owners (granted_by);
create index app_owners_revoked_by_idx on public.app_owners (revoked_by);

alter table public.app_owners enable row level security;

revoke all on table public.app_owners from public, anon, authenticated;
grant select on table public.app_owners to authenticated;

-- -----------------------------------------------------------------------------
-- Role → permission mapping: Owner holds every permission in the catalog
-- -----------------------------------------------------------------------------
insert into public.role_permissions (role, permission)
select 'owner'::public.app_role, key from public.permissions
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Core Owner helpers (private schema, SECURITY DEFINER)
-- -----------------------------------------------------------------------------
create or replace function private.is_app_owner_user(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null and exists (
    select 1
    from public.app_owners ao
    where ao.user_id = p_user_id
      and ao.revoked_at is null
  );
$$;

create or replace function private.is_app_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_app_owner_user(auth.uid());
$$;

revoke all on function private.is_app_owner_user(uuid) from public;
revoke all on function private.is_app_owner() from public;
grant execute on function private.is_app_owner_user(uuid) to authenticated, service_role;
grant execute on function private.is_app_owner() to authenticated, service_role;

-- RLS policies on public.app_owners (read-only for authenticated; zero write policies)
create policy app_owners_select_own
  on public.app_owners
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy app_owners_select_admin
  on public.app_owners
  for select
  to authenticated
  using (
    (select private.is_app_owner())
    or (select private.has_permission('users.manage', (select private.current_university_id())))
  );

-- Guard against leaving the app with zero Owners from an authenticated call
create or replace function private.validate_app_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.revoked_at is not null
     and old.revoked_at is null
     and (select current_setting('role', true)) = 'authenticated'
     and not exists (
       select 1 from public.app_owners ao
       where ao.revoked_at is null and ao.id <> new.id
     ) then
    raise exception 'Get Active needs at least one Owner' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.validate_app_owner() from public;

create trigger app_owners_validate
  before insert or update on public.app_owners
  for each row execute function private.validate_app_owner();

-- -----------------------------------------------------------------------------
-- Integrate Owner into existing RBAC, admin, event host and query helpers
-- -----------------------------------------------------------------------------
create or replace function private.is_university_admin(p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_university_id is not null and (
    exists (
      select 1
      from public.university_admins ua
      where ua.user_id = auth.uid()
        and ua.university_id = p_university_id
        and ua.revoked_at is null
    )
    or private.is_app_owner()
  );
$$;

create or replace function private.is_university_admin_user(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null and p_university_id is not null and (
    exists (
      select 1
      from public.university_admins ua
      where ua.user_id = p_user_id
        and ua.university_id = p_university_id
        and ua.revoked_at is null
    )
    or private.is_app_owner_user(p_user_id)
  );
$$;

create or replace function private.user_roles(p_user_id uuid, p_university_id uuid)
returns setof public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p.account_type = 'active_member'
                and not private.has_current_active_member_membership(p.id)
             then 'student'::public.app_role
           else p.account_type::text::public.app_role
         end
  from public.profiles p
  where p.id = p_user_id
    and p.university_id = p_university_id
    and p.verification_status = 'verified'
  union
  select 'university_admin'::public.app_role
  from public.university_admins ua
  where ua.user_id = p_user_id
    and ua.university_id = p_university_id
    and ua.revoked_at is null
  union
  select 'owner'::public.app_role
  from public.app_owners ao
  where ao.user_id = p_user_id
    and ao.revoked_at is null
    and p_university_id is not null;
$$;

create or replace function private.permission_universities(p_permission text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct c.u), '{}')
  from (
    select p.university_id as u from public.profiles p where p.id = auth.uid()
    union
    select ua.university_id from public.university_admins ua
     where ua.user_id = auth.uid() and ua.revoked_at is null
    union
    select g.university_id from public.user_permission_grants g where g.user_id = auth.uid()
    union
    select u.id from public.universities u where private.is_app_owner()
  ) c
  where c.u is not null
    and private.has_permission(p_permission, c.u);
$$;

create or replace function private.is_school_host(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.user_roles(p_user_id, p_university_id) r(role)
    where r.role in ('faculty', 'staff', 'active_alum', 'university_admin', 'owner')
  );
$$;

-- Public RPC: the signed-in user's effective roles at their university.
create or replace function public.my_roles()
returns table (role public.app_role)
language sql
stable
security definer
set search_path = ''
as $$
  select r.role
  from private.user_roles(auth.uid(), private.current_university_id()) r(role);
$$;

revoke all on function public.my_roles() from public, anon;
grant execute on function public.my_roles() to authenticated;

-- -----------------------------------------------------------------------------
-- Protect Owners from suspension and verification removal
-- -----------------------------------------------------------------------------
create or replace function private.suspend_member(
  p_university_id uuid,
  p_user_id       uuid,
  p_days          integer,
  p_reason        text,
  p_report_id     uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ends   timestamptz;
  v_id     uuid;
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
  if private.is_app_owner_user(p_user_id) then
    raise exception 'Owners can''t be suspended' using errcode = '42501';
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

create or replace function public.admin_set_verification(
  p_user_id  uuid,
  p_verified boolean,
  p_reason   text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_reason text;
  v_p      public.profiles;
  v_email  text;
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can change verification' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  if p_user_id = auth.uid() then
    raise exception 'You can''t change your own verification' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni for update;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;

  if not p_verified then
    if v_p.verification_status <> 'verified' then
      raise exception 'Only verified accounts can have verification removed' using errcode = '23514';
    end if;
    if private.is_app_owner_user(p_user_id) then
      raise exception 'Owners can''t have verification removed' using errcode = '23514';
    end if;
    if exists (select 1 from public.university_admins ua where ua.user_id = p_user_id
               and ua.university_id = v_uni and ua.revoked_at is null) then
      raise exception 'Remove their University Admin role first' using errcode = '23514';
    end if;
    update public.profiles
    set verification_status = 'rejected', verified_at = null, verification_note = v_reason
    where id = p_user_id;
    perform private.write_audit(v_uni, 'account.verification_removed', 'profiles', p_user_id::text,
      jsonb_build_object('user_id', p_user_id, 'account_type', v_p.account_type, 'reason', v_reason));
  else
    if v_p.verification_status <> 'rejected' then
      raise exception 'Only declined or removed accounts can be restored here (pending ones go through Verify accounts)'
        using errcode = '23514';
    end if;
    select u.email into v_email from auth.users u where u.id = p_user_id;
    if v_p.account_type in ('student', 'faculty', 'staff', 'active_member')
       and not private.email_matches_rule(
             v_email, v_uni,
             case when v_p.account_type = 'active_member' then 'student'::public.account_type
                  else v_p.account_type end) then
      raise exception 'Their email no longer fits the school email rule' using errcode = '23514';
    end if;
    update public.profiles
    set verification_status = 'verified', verified_at = now(), verification_note = null
    where id = p_user_id;
    perform private.write_audit(v_uni, 'account.verification_restored', 'profiles', p_user_id::text,
      jsonb_build_object('user_id', p_user_id, 'account_type', v_p.account_type, 'reason', v_reason));
    perform private.notify(p_user_id, 'account', 'Your account is verified again', v_reason,
      jsonb_build_object('route', '/'));
  end if;
end;
$$;
revoke all on function public.admin_set_verification(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_verification(uuid, boolean, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Dashboard overview, member directory, and member detail include Owner state
-- -----------------------------------------------------------------------------
create or replace function public.dashboard_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_uni   uuid := private.current_university_id();
  v_admin boolean;
  v_owner boolean;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if v_uni is null or not exists (
    select 1 from public.profiles p where p.id = v_uid and p.verification_status = 'verified'
  ) then
    raise exception 'Your account isn''t verified yet' using errcode = '42501';
  end if;
  v_admin := private.is_university_admin(v_uni);
  v_owner := private.is_app_owner();

  return jsonb_build_object(
    'is_university_admin', v_admin,
    'is_owner', v_owner,
    'university_analytics', private.has_permission('analytics.view_university', v_uni),
    'my_events', case when private.has_permission('events.create', v_uni) then jsonb_build_object(
        'upcoming', (select count(*) from public.events e where e.created_by = v_uid
                     and e.status = 'published' and e.ends_at > now()),
        'drafts', (select count(*) from public.events e where e.created_by = v_uid
                   and e.status = 'draft'),
        'going_upcoming', coalesce((select sum(e.going_count) from public.events e
                   where e.created_by = v_uid and e.status = 'published' and e.ends_at > now()), 0),
        'check_ins_30d', (select count(*) from public.event_attendance a
                   join public.events e on e.id = a.event_id
                   where e.created_by = v_uid and a.status = 'verified'
                     and a.checked_in_at > now() - interval '30 days'))
      end,
    'queues', jsonb_build_object(
      'pending_accounts', case when private.has_permission('users.manage', v_uni) then
          (select count(*) from public.profiles p where p.university_id = v_uni
           and p.verification_status = 'pending'
           and p.account_type in ('faculty', 'staff', 'alumni')) end,
      'active_member_applications',
        case when private.has_permission('applications.review_active_member', v_uni) then
          (select count(*) from public.active_member_applications a
           where a.university_id = v_uni and a.status = 'pending') end,
      'content_reports', case when private.can_moderate_reports(v_uni) then
          (select count(distinct private.report_target_key(r))
           from public.content_reports r where r.university_id = v_uni and r.status = 'open') end,
      'yard_review', case when private.yard_can_moderate(v_uni) then
          (select count(*) from public.yard_listings l
           where l.university_id = v_uni and l.status <> 'removed'
             and (l.status = 'pending_review' or exists (
               select 1 from public.yard_reports r
               where r.listing_id = l.id and r.status = 'open'))) end,
      'yard_restrictions', case when private.yard_can_moderate(v_uni) then
          (select count(*) from public.yard_restrictions r
           where r.university_id = v_uni and r.lifted_at is null
             and (r.ends_at is null or r.ends_at > now())) end,
      'manual_check_ins', case when v_admin then
          (select count(*) from public.event_attendance a
           where a.university_id = v_uni and a.status = 'pending' and a.method = 'manual') end,
      'organization_contacts', case when v_admin then
          (select count(*) from public.organization_contacts c
           where c.university_id = v_uni and c.status = 'pending') end,
      'member_suspensions', case when private.can_moderate_members(v_uni) then
          (select count(*) from public.member_suspensions s
           where s.university_id = v_uni and s.lifted_at is null
             and (s.ends_at is null or s.ends_at > now())) end
    )
  );
end;
$$;
revoke all on function public.dashboard_overview() from public, anon;
grant execute on function public.dashboard_overview() to authenticated;

drop function public.admin_list_members(text, public.account_type, public.verification_status, boolean, integer, integer);

create function public.admin_list_members(
  p_search       text default null,
  p_account_type public.account_type default null,
  p_status       public.verification_status default null,
  p_admins_only  boolean default false,
  p_limit        integer default 50,
  p_offset       integer default 0
)
returns table (
  id                  uuid,
  display_name        text,
  username            text,
  email               text,
  avatar_path         text,
  account_type        public.account_type,
  verification_status public.verification_status,
  job_title           text,
  graduation_year     smallint,
  is_admin            boolean,
  is_owner            boolean,
  grant_count         integer,
  created_at          timestamptz,
  total_count         bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uni    uuid := private.current_university_id();
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can see the member directory' using errcode = '42501';
  end if;
  if v_search is not null and char_length(v_search) > 100 then
    raise exception 'Search is too long' using errcode = '22023';
  end if;
  return query
  with m as (
    select p.*, u.email::text as email,
           exists (select 1 from public.university_admins ua where ua.user_id = p.id
                   and ua.university_id = v_uni and ua.revoked_at is null) as is_admin,
           exists (select 1 from public.app_owners ao where ao.user_id = p.id
                   and ao.revoked_at is null) as is_owner
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.university_id = v_uni
      and (p_account_type is null or p.account_type = p_account_type)
      and (p_status is null or p.verification_status = p_status)
      and (v_search is null
           or p.display_name ilike '%' || v_search || '%'
           or p.username::text ilike '%' || v_search || '%'
           or u.email::text ilike '%' || v_search || '%')
  )
  select m.id, m.display_name, m.username::text, m.email, m.avatar_path, m.account_type,
         m.verification_status, m.job_title, m.graduation_year, m.is_admin, m.is_owner,
         (select count(*)::integer from public.user_permission_grants g
          where g.user_id = m.id and g.university_id = v_uni and g.revoked_at is null
            and (g.expires_at is null or g.expires_at > now())),
         m.created_at,
         count(*) over ()
  from m
  where not p_admins_only or m.is_admin or m.is_owner
  order by m.is_owner desc, (m.verification_status = 'pending') desc, lower(m.display_name), m.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.admin_list_members(text, public.account_type, public.verification_status, boolean, integer, integer) from public, anon;
grant execute on function public.admin_list_members(text, public.account_type, public.verification_status, boolean, integer, integer) to authenticated;

create or replace function public.admin_member(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni uuid := private.current_university_id();
  v_p   public.profiles;
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can see member details' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_p.id,
    'display_name', v_p.display_name,
    'username', v_p.username,
    'email', (select u.email from auth.users u where u.id = v_p.id),
    'email_confirmed', (select u.email_confirmed_at is not null from auth.users u where u.id = v_p.id),
    'avatar_path', v_p.avatar_path,
    'account_type', v_p.account_type,
    'verification_status', v_p.verification_status,
    'verification_note', v_p.verification_note,
    'verified_at', v_p.verified_at,
    'job_title', v_p.job_title,
    'graduation_year', v_p.graduation_year,
    'created_at', v_p.created_at,
    'is_self', v_p.id = auth.uid(),
    'viewer_is_owner', private.is_app_owner(),
    'owner', (select jsonb_build_object('granted_at', ao.granted_at,
                                        'granted_by', nullif(gp.display_name, ''))
              from public.app_owners ao
              left join public.profiles gp on gp.id = ao.granted_by
              where ao.user_id = v_p.id and ao.revoked_at is null),
    'owner_count', (select count(*) from public.app_owners ao where ao.revoked_at is null),
    'admin', (select jsonb_build_object('granted_at', ua.granted_at,
                                        'granted_by', nullif(gp.display_name, ''))
              from public.university_admins ua
              left join public.profiles gp on gp.id = ua.granted_by
              where ua.user_id = v_p.id and ua.university_id = v_uni and ua.revoked_at is null),
    'admin_count', (select count(*) from public.university_admins ua
                    where ua.university_id = v_uni and ua.revoked_at is null),
    'grants', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id, 'permission', g.permission, 'granted_at', g.granted_at,
               'expires_at', g.expires_at, 'granted_by', nullif(gp.display_name, ''))
             order by g.granted_at desc)
      from public.user_permission_grants g
      left join public.profiles gp on gp.id = g.granted_by
      where g.user_id = v_p.id and g.university_id = v_uni and g.revoked_at is null
        and (g.expires_at is null or g.expires_at > now())), '[]'::jsonb),
    'role_permissions', coalesce((
      select jsonb_agg(rp.permission order by rp.permission)
      from public.role_permissions rp
      where rp.role = v_p.account_type::text::public.app_role), '[]'::jsonb),
    'yard_restriction', (
      select jsonb_build_object('id', r.id, 'reason', r.reason, 'ends_at', r.ends_at,
                                'automatic', r.automatic)
      from public.yard_restrictions r
      where r.user_id = v_p.id and r.lifted_at is null and (r.ends_at is null or r.ends_at > now())
      order by r.created_at desc limit 1),
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'role', om.role,
                                          'status', o.status) order by o.name)
      from public.organization_members om
      join public.organizations o on o.id = om.organization_id
      where om.user_id = v_p.id), '[]'::jsonb),
    'counts', jsonb_build_object(
      'events_created', (select count(*) from public.events e where e.created_by = v_p.id),
      'posts', (select count(*) from public.posts po where po.author_id = v_p.id),
      'check_ins', (select count(*) from public.event_attendance a
                    where a.user_id = v_p.id and a.status = 'verified'),
      'yard_listings', (select count(*) from public.yard_listings yl where yl.seller_id = v_p.id)
    ),
    'audit', case when private.has_permission('audit_log.view', v_uni) then coalesce((
      select jsonb_agg(x order by x.created_at desc) from (
        select al.id, al.action, al.created_at, nullif(ap.display_name, '') as actor_name,
               al.metadata ->> 'reason' as reason
        from public.audit_log al
        left join public.profiles ap on ap.id = al.actor_id
        where al.university_id = v_uni
          and (al.target_id = v_p.id::text or al.metadata ->> 'user_id' = v_p.id::text)
        order by al.created_at desc
        limit 20) x), '[]'::jsonb) end
  );
end;
$$;
revoke all on function public.admin_member(uuid) from public, anon;
grant execute on function public.admin_member(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Safe Owner assignment:
--   1. Operator SQL / service_role bootstrap by email (never callable by clients)
--   2. In-app Owner-to-Owner management (only existing active Owners)
-- -----------------------------------------------------------------------------
create or replace function private.grant_app_owner_by_email(
  p_email  text,
  p_reason text default 'Founder owner assignment'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_reason text := private.require_reason(coalesce(nullif(btrim(p_reason), ''), 'Founder owner assignment'));
  v_uid    uuid;
  v_conf   timestamptz;
  v_p      public.profiles;
  v_id     uuid;
begin
  if v_email = '' then
    raise exception 'Provide an email address' using errcode = '22023';
  end if;
  select u.id, u.email_confirmed_at into v_uid, v_conf
  from auth.users u
  where lower(u.email) = v_email
  limit 1;
  if v_uid is null then
    raise exception 'No account found with that email' using errcode = 'P0002';
  end if;
  if v_conf is null then
    raise exception 'The account must confirm its email before being made an Owner' using errcode = '23514';
  end if;

  select * into v_p from public.profiles p where p.id = v_uid for update;
  if not found then
    raise exception 'Profile not found for that account' using errcode = 'P0002';
  end if;
  if v_p.university_id is null then
    raise exception 'The account must be linked to a university first' using errcode = '23514';
  end if;

  if exists (select 1 from public.app_owners ao where ao.user_id = v_uid and ao.revoked_at is null) then
    raise exception 'This account is already an Owner' using errcode = '23505';
  end if;

  if v_p.verification_status <> 'verified' then
    update public.profiles
    set verification_status = 'verified',
        verified_at = coalesce(verified_at, now()),
        verification_note = null
    where id = v_uid;
  end if;

  insert into public.app_owners (user_id, granted_by, reason)
  values (v_uid, null, v_reason)
  returning id into v_id;

  perform private.write_audit(v_p.university_id, 'owner.appointed', 'profiles', v_uid::text,
    jsonb_build_object('user_id', v_uid, 'reason', v_reason, 'via', 'operator'));
  perform private.notify(v_uid, 'account', 'You''re now a Get Active Owner',
    'You have full Owner access across Get Active, including all University Admin tools.',
    jsonb_build_object('route', '/dashboard'));

  return v_id;
end;
$$;
revoke all on function private.grant_app_owner_by_email(text, text) from public, anon, authenticated;
grant execute on function private.grant_app_owner_by_email(text, text) to service_role;

create or replace function private.revoke_app_owner_by_email(
  p_email  text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_reason text := private.require_reason(p_reason);
  v_uid    uuid;
  v_p      public.profiles;
  v_id     uuid;
begin
  if v_email = '' then
    raise exception 'Provide an email address' using errcode = '22023';
  end if;
  select u.id into v_uid from auth.users u where lower(u.email) = v_email limit 1;
  if v_uid is null then
    raise exception 'No account found with that email' using errcode = 'P0002';
  end if;
  select * into v_p from public.profiles p where p.id = v_uid;

  update public.app_owners
  set revoked_at = now(), revoked_by = null, reason = v_reason
  where user_id = v_uid and revoked_at is null
  returning id into v_id;

  if v_id is null then
    raise exception 'This account isn''t an Owner' using errcode = 'P0002';
  end if;

  if v_p.university_id is not null then
    perform private.write_audit(v_p.university_id, 'owner.removed', 'profiles', v_uid::text,
      jsonb_build_object('user_id', v_uid, 'reason', v_reason, 'via', 'operator'));
  end if;
  perform private.notify(v_uid, 'account', 'Owner role removed', v_reason,
    jsonb_build_object('route', '/profile'));

  return v_id;
end;
$$;
revoke all on function private.revoke_app_owner_by_email(text, text) from public, anon, authenticated;
grant execute on function private.revoke_app_owner_by_email(text, text) to service_role;

create or replace function public.owner_set_app_owner(
  p_user_id uuid,
  p_make    boolean,
  p_reason  text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text;
  v_p      public.profiles;
  v_conf   timestamptz;
  v_row    public.app_owners;
begin
  if not private.is_app_owner() then
    raise exception 'Only Owners can manage the Owner role' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);

  select * into v_p from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;

  select * into v_row from public.app_owners ao
  where ao.user_id = p_user_id and ao.revoked_at is null;

  if p_make then
    if p_user_id = auth.uid() then
      raise exception 'You can''t grant Owner to yourself' using errcode = '42501';
    end if;
    if v_row.id is not null then
      raise exception 'This member is already an Owner' using errcode = '23505';
    end if;
    select u.email_confirmed_at into v_conf from auth.users u where u.id = p_user_id;
    if v_conf is null then
      raise exception 'This member must confirm their email first' using errcode = '23514';
    end if;
    if v_p.university_id is null then
      raise exception 'This member must belong to a university first' using errcode = '23514';
    end if;

    if v_p.verification_status <> 'verified' then
      update public.profiles
      set verification_status = 'verified',
          verified_at = coalesce(verified_at, now()),
          verification_note = null
      where id = p_user_id;
    end if;

    insert into public.app_owners (user_id, granted_by, reason)
    values (p_user_id, auth.uid(), v_reason);

    perform private.write_audit(v_p.university_id, 'owner.appointed', 'profiles', p_user_id::text,
      jsonb_build_object('user_id', p_user_id, 'reason', v_reason));
    perform private.notify(p_user_id, 'account', 'You''re now a Get Active Owner',
      'You have full Owner access across Get Active, including all University Admin tools.',
      jsonb_build_object('route', '/dashboard'));
  else
    if v_row.id is null then
      raise exception 'This member isn''t an Owner' using errcode = 'P0002';
    end if;
    update public.app_owners
    set revoked_at = now(), revoked_by = auth.uid(), reason = v_reason
    where id = v_row.id;

    if v_p.university_id is not null then
      perform private.write_audit(v_p.university_id, 'owner.removed', 'profiles', p_user_id::text,
        jsonb_build_object('user_id', p_user_id, 'reason', v_reason));
    end if;
    perform private.notify(p_user_id, 'account', 'Owner role removed', v_reason,
      jsonb_build_object('route', '/profile'));
  end if;
end;
$$;
revoke all on function public.owner_set_app_owner(uuid, boolean, text) from public, anon;
grant execute on function public.owner_set_app_owner(uuid, boolean, text) to authenticated;
