-- =============================================================================
-- 0200: profiles, university admins, permission catalog, role → permission map,
--       per-user permission grants, and the permission-check functions.
--
-- Backend RBAC is the single source of truth (spec §15, §16, §47):
-- "The client must never be trusted to determine its own permissions."
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- -----------------------------------------------------------------------------
create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  university_id       uuid references public.universities (id) on delete restrict,
  account_type        public.account_type not null default 'student',
  verification_status public.verification_status not null default 'unverified',
  verified_at         timestamptz,
  display_name        text not null default '' check (char_length(display_name) <= 80),
  username            extensions.citext unique
                        check (username ~ '^[a-zA-Z0-9_.]{3,30}$'),
  avatar_path         text check (char_length(avatar_path) <= 512),
  bio                 text not null default '' check (char_length(bio) <= 500),
  -- Faculty / Staff job title (spec §10-§11)
  job_title           text check (char_length(job_title) <= 120),
  graduation_year     smallint check (graduation_year between 1900 and 2100),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint profiles_verified_needs_university
    check (verification_status <> 'verified' or university_id is not null)
);

comment on column public.profiles.account_type is
  'One of the six standard account types. Elevated types (active_member, active_alum) and '
  'verification can only be set by privileged backend functions, never by the user.';

create index profiles_university_id_idx on public.profiles (university_id);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- University Admins: a separate role, not an account type (spec §8, §15)
-- -----------------------------------------------------------------------------
create table public.university_admins (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  granted_by    uuid references public.profiles (id) on delete set null,
  granted_at    timestamptz not null default now(),
  revoked_at    timestamptz,
  revoked_by    uuid references public.profiles (id) on delete set null
);

-- At most one active admin assignment per user per university.
create unique index university_admins_active_key
  on public.university_admins (university_id, user_id)
  where revoked_at is null;
create index university_admins_user_idx on public.university_admins (user_id);

-- -----------------------------------------------------------------------------
-- Permission catalog and role → permission mapping
-- -----------------------------------------------------------------------------
create table public.permissions (
  key         text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  description text not null,
  -- Can a University Admin grant this permission to an individual user?
  grantable   boolean not null default false
);

create table public.role_permissions (
  role       public.app_role not null,
  permission text not null references public.permissions (key) on delete cascade,
  primary key (role, permission)
);

-- Individual, auditable grants on top of the role defaults. Used for the
-- "when authorized" cases in the spec, e.g. Faculty approving Active Member
-- applications (§10) or Faculty tracking attendance university-wide.
create table public.user_permission_grants (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  permission    text not null references public.permissions (key) on delete cascade,
  granted_by    uuid references public.profiles (id) on delete set null,
  granted_at    timestamptz not null default now(),
  expires_at    timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid references public.profiles (id) on delete set null,
  constraint user_permission_grants_expiry check (expires_at is null or expires_at > granted_at)
);

create unique index user_permission_grants_active_key
  on public.user_permission_grants (user_id, university_id, permission)
  where revoked_at is null;

-- -----------------------------------------------------------------------------
-- Permission catalog (keep in sync with src/features/rbac/permissions.ts)
-- -----------------------------------------------------------------------------
insert into public.permissions (key, description, grantable) values
  ('events.view',                    'View university events',                                   false),
  ('events.register',                'Register for events and select I''m Going',                 false),
  ('events.create',                  'Create and publish events',                                false),
  ('events.manage_own',              'Edit and manage events you created',                       false),
  ('events.manage_any',              'Manage any event at the university',                       true),
  ('attendance.check_in',            'Use I''m Here to record your own attendance',               false),
  ('attendance.view_own',            'View your own attendance history',                         false),
  ('attendance.view_own_events',     'View attendance for events you manage',                    false),
  ('attendance.view_university',     'View attendance across the university',                    true),
  ('posts.view',                     'View posts',                                               false),
  ('posts.interact',                 'Like and share posts',                                     false),
  ('posts.create',                   'Create and publish posts',                                 false),
  ('posts.moderate',                 'Moderate posts',                                           true),
  ('reports.create',                 'Report posts, users and listings',                         false),
  ('community.friend_finder',        'Use Friend Finder',                                        false),
  ('community.next_door',            'Use Next Door',                                            false),
  ('hypeman.use',                    'Use HYPE MAN',                                             false),
  ('yard.view',                      'Browse The Yard',                                          false),
  ('yard.list',                      'Create listings in The Yard',                              false),
  ('yard.moderate',                  'Moderate The Yard',                                        true),
  ('organizations.manage_own',       'Create and manage your organization profiles',             false),
  ('analytics.view_own_events',      'View analytics for events you manage',                     false),
  ('analytics.view_university',      'View university-wide analytics',                           true),
  ('insights.view_ai_feedback',      'Receive AI event feedback and recommendations',            false),
  ('applications.review_active_member', 'Review and approve Active Member applications',         true),
  ('users.manage',                   'Manage users at the university',                           false),
  ('roles.manage',                   'Assign roles, admins and permission grants',               false),
  ('university.manage_settings',     'Manage campus information and university settings',        false),
  ('moderation.manage',              'Manage moderation, restrictions and safety systems',       true),
  ('audit_log.view',                 'View audit records',                                       false);

-- Base campus experience shared by Students, Faculty, Staff and Active Members.
with base(permission) as (
  values ('events.view'), ('events.register'), ('attendance.check_in'), ('attendance.view_own'),
         ('posts.view'), ('posts.interact'), ('reports.create'), ('community.friend_finder'),
         ('community.next_door'), ('hypeman.use'), ('yard.view'), ('yard.list')
),
alumni_base(permission) as (
  values ('events.view'), ('events.register'), ('posts.view'), ('posts.interact'),
         ('reports.create'), ('hypeman.use'), ('yard.view'), ('yard.list')
),
creator(permission) as (
  values ('events.create'), ('events.manage_own'), ('attendance.view_own_events'),
         ('analytics.view_own_events'), ('insights.view_ai_feedback'), ('posts.create')
)
insert into public.role_permissions (role, permission)
-- §9 Student: standard user. Cannot post, create events, or administer.
select 'student'::public.app_role, permission from base
union all
-- §10 Faculty: student experience + creator tools + university-wide analytics.
-- Active Member approval is "when authorized" → individual grant, not a default.
select 'faculty', permission from base
union all select 'faculty', permission from creator
union all select 'faculty', 'analytics.view_university'
union all
-- §11 Staff: creator tools for their own events. No university-wide analytics and
-- no Active Member approval authority by default.
select 'staff', permission from base
union all select 'staff', permission from creator
union all
-- §12 Active Member: approved creators with organization profiles.
select 'active_member', permission from base
union all select 'active_member', permission from creator
union all select 'active_member', 'organizations.manage_own'
union all
-- §13 Alumni: free account; view/share content, HYPE MAN, The Yard. No posting.
select 'alumni', permission from alumni_base
union all
-- §14 Active Alum: paid alumni with creator tools.
select 'active_alum', permission from alumni_base
union all select 'active_alum', permission from creator
union all
-- §15 University Admin: every permission, scoped to their university.
select 'university_admin', key from public.permissions;

-- -----------------------------------------------------------------------------
-- Permission-check functions (private schema; SECURITY DEFINER so they can read
-- the RBAC tables regardless of the caller's RLS visibility).
-- -----------------------------------------------------------------------------

-- University of the signed-in user.
create or replace function private.current_university_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.university_id from public.profiles p where p.id = auth.uid();
$$;

create or replace function private.is_university_admin(p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.university_admins ua
    where ua.user_id = auth.uid()
      and ua.university_id = p_university_id
      and ua.revoked_at is null
  );
$$;

-- Effective roles for a user within a university:
--   * their account_type, but only once their university affiliation is verified
--   * university_admin when they hold an active admin assignment there
create or replace function private.user_roles(p_user_id uuid, p_university_id uuid)
returns setof public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.account_type::text::public.app_role
  from public.profiles p
  where p.id = p_user_id
    and p.university_id = p_university_id
    and p.verification_status = 'verified'
  union
  select 'university_admin'::public.app_role
  from public.university_admins ua
  where ua.user_id = p_user_id
    and ua.university_id = p_university_id
    and ua.revoked_at is null;
$$;

-- Does the signed-in user hold a permission at a university?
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
    );
$$;

revoke all on function private.current_university_id() from public;
revoke all on function private.is_university_admin(uuid) from public;
revoke all on function private.user_roles(uuid, uuid) from public;
revoke all on function private.has_permission(text, uuid) from public;
grant execute on function private.current_university_id() to authenticated, service_role;
grant execute on function private.is_university_admin(uuid) to authenticated, service_role;
grant execute on function private.user_roles(uuid, uuid) to authenticated, service_role;
grant execute on function private.has_permission(text, uuid) to authenticated, service_role;

-- Public RPC: the signed-in user's effective permissions at their university.
-- The client uses this ONLY to shape the UI; the database still enforces every rule.
create or replace function public.my_permissions()
returns table (permission text)
language sql
stable
security definer
set search_path = ''
as $$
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
    and (g.expires_at is null or g.expires_at > now());
$$;

revoke all on function public.my_permissions() from public, anon;
grant execute on function public.my_permissions() to authenticated;
