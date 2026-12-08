-- =============================================================================
-- 2500: Phase 6 — organizations (spec §12, §23, §33, §46).
--
--   * public.organizations: Active Member organization / activity profiles
--     (name, logo, description, university, category, contact information),
--     scoped to a university. Created by Active Members and University Admins
--     (organizations.manage_own). An approved Active Member application creates
--     the applicant's first organization automatically.
--   * public.organization_members: the owner plus officers who co-manage the
--     profile. Officers must be Active Members (or admins) at the same
--     university; only the owner (or an admin) adds or removes them.
--   * public.organization_followers: members follow organizations to get their
--     new events and posts (spec §32). Only counts are exposed, never lists.
--   * Events can be hosted by an organization (events.organization_id). Only
--     the organization's managers can do that; the organizer label is the
--     organization's name, set by the database.
--   * Audience: an organization run by an Active Member is member content and,
--     like member events, is hidden from Alumni / Active Alum accounts. Admin
--     (school) organizations are visible to everyone at the university.
--   * University Admins can edit, suspend, restore or delete any organization at
--     their university; those actions are audit logged and the owner is told.
--   * organization-logos storage bucket (private, signed URLs).
--   * search_campus() returns organizations.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.organizations (
  id               uuid primary key default gen_random_uuid(),
  university_id    uuid not null references public.universities (id) on delete cascade,
  owner_id         uuid not null references public.profiles (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 2 and 80),
  category         text not null check (category in (
                     'student_organization', 'greek_life', 'sports_recreation', 'arts_culture',
                     'academic_professional', 'service_community', 'faith_spiritual',
                     'entertainment_promoter', 'business_vendor', 'campus_office', 'other')),
  description      text not null default '' check (char_length(description) <= 2000),
  logo_path        text check (char_length(logo_path) <= 512),
  contact_email    extensions.citext
                     check (char_length(contact_email) <= 254
                            and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contact_phone    text check (contact_phone ~ '^\+?[0-9][0-9 ().-]{6,19}$'),
  website_url      text check (char_length(website_url) <= 300
                               and website_url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'),
  instagram_handle text check (instagram_handle ~ '^[A-Za-z0-9._]{1,30}$'),
  -- university = run by a University Admin (school organization, visible to
  -- alumni); member = run by an Active Member (hidden from alumni). Set by the
  -- database at creation, like events.host_kind.
  kind             public.event_host_kind not null default 'member',
  status           text not null default 'active' check (status in ('active', 'suspended')),
  suspended_reason text check (char_length(suspended_reason) <= 300),
  suspended_at     timestamptz,
  follower_count   integer not null default 0 check (follower_count >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint organizations_suspension_consistency check (
    (status = 'active' and suspended_at is null and suspended_reason is null)
    or (status = 'suspended' and suspended_at is not null and suspended_reason is not null))
);

comment on table public.organizations is
  'Organization / activity profiles (spec §23). Managed by organization_members; RLS + guard trigger enforce who may write what.';

create unique index organizations_name_key
  on public.organizations (university_id, lower(btrim(name)));
create index organizations_directory_idx on public.organizations (university_id, status, name);
create index organizations_owner_idx on public.organizations (owner_id);

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function private.set_updated_at();

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null check (role in ('owner', 'officer')),
  added_by        uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create unique index organization_members_one_owner
  on public.organization_members (organization_id) where role = 'owner';
create index organization_members_user_idx on public.organization_members (user_id);
create index organization_members_added_by_idx on public.organization_members (added_by);

create table public.organization_followers (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index organization_followers_user_idx on public.organization_followers (user_id);
create index organization_followers_recent_idx on public.organization_followers (organization_id, created_at desc);

alter table public.events
  add column organization_id uuid references public.organizations (id) on delete set null;
create index events_organization_idx on public.events (organization_id, starts_at);
comment on column public.events.organization_id is
  'Organization hosting the event (set at creation by one of its managers; can''t change).';

-- -----------------------------------------------------------------------------
-- Permission helpers (SECURITY DEFINER, private schema)
-- -----------------------------------------------------------------------------

-- Can the signed-in user manage this organization? Its owner or an officer who
-- still holds organizations.manage_own at its university, or a University Admin.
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
           or (private.has_permission('organizations.manage_own', o.university_id)
               and exists (select 1 from public.organization_members m
                           where m.organization_id = o.id and m.user_id = auth.uid())))
  );
$$;

-- Owner (with the permission) or a University Admin.
create or replace function private.is_org_owner(p_org_id uuid)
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
           or (o.owner_id = auth.uid()
               and private.has_permission('organizations.manage_own', o.university_id)))
  );
$$;

-- Can the signed-in user see this organization? Active organizations at their
-- university, following the alumni audience rule; managers always can.
create or replace function private.can_view_org(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_org_id
      and ((o.status = 'active'
            and private.has_permission('events.view', o.university_id)
            and (o.kind = 'university' or private.viewer_sees_member_events()))
           or private.can_manage_org(o.id))
  );
$$;

-- Same rule for a given user (used for follower notifications).
create or replace function private.org_audience_allows(p_user_id uuid, p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_org_id
      and o.status = 'active'
      and (o.kind = 'university' or private.user_sees_member_events(p_user_id, o.university_id))
  );
$$;

-- Does a user (not necessarily the caller) hold a role permission at a university?
create or replace function private.user_has_role_permission(
  p_user_id uuid, p_permission text, p_university_id uuid)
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
  );
$$;

revoke all on function private.can_manage_org(uuid) from public;
revoke all on function private.is_org_owner(uuid) from public;
revoke all on function private.can_view_org(uuid) from public;
revoke all on function private.org_audience_allows(uuid, uuid) from public;
revoke all on function private.user_has_role_permission(uuid, text, uuid) from public;
grant execute on function private.can_manage_org(uuid) to authenticated;
grant execute on function private.is_org_owner(uuid) to authenticated;
grant execute on function private.can_view_org(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Write rules (SECURITY INVOKER so privileged callers skip client rules)
-- -----------------------------------------------------------------------------
create or replace function private.guard_organization_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_owned integer;
  v_admin boolean;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  v_admin := private.is_university_admin(new.university_id);

  if tg_op = 'INSERT' then
    new.owner_id := auth.uid();
    new.follower_count := 0;
    new.status := 'active';
    new.suspended_reason := null;
    new.suspended_at := null;
    new.kind := case when v_admin then 'university'::public.event_host_kind
                     else 'member'::public.event_host_kind end;
    -- §44 rate limiting / abuse prevention.
    select count(*) into v_owned from public.organizations where owner_id = auth.uid();
    if v_owned >= 5 then
      raise exception 'You can run up to 5 organizations' using errcode = '54000';
    end if;
  else
    if new.owner_id is distinct from old.owner_id
       or new.university_id is distinct from old.university_id
       or new.kind is distinct from old.kind
       or new.follower_count is distinct from old.follower_count
       or new.created_at is distinct from old.created_at then
      raise exception 'That organization field can''t be changed' using errcode = '42501';
    end if;
    if new.status is distinct from old.status
       or new.suspended_reason is distinct from old.suspended_reason then
      if not v_admin then
        raise exception 'Only University Admins can suspend or restore organizations'
          using errcode = '42501';
      end if;
      if new.status = 'suspended' then
        new.suspended_reason := nullif(btrim(coalesce(new.suspended_reason, '')), '');
        if new.suspended_reason is null then
          raise exception 'Give a reason for suspending the organization' using errcode = '23514';
        end if;
        new.suspended_at := coalesce(old.suspended_at, now());
      else
        new.suspended_reason := null;
        new.suspended_at := null;
      end if;
    elsif new.suspended_at is distinct from old.suspended_at then
      raise exception 'That organization field can''t be changed' using errcode = '42501';
    end if;
  end if;

  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  new.description := btrim(new.description);
  new.contact_email := nullif(btrim(coalesce(new.contact_email::text, '')), '');
  new.contact_phone := nullif(btrim(coalesce(new.contact_phone, '')), '');
  new.website_url := nullif(btrim(coalesce(new.website_url, '')), '');
  new.instagram_handle := nullif(ltrim(btrim(coalesce(new.instagram_handle, '')), '@'), '');
  if new.logo_path is not null
     and new.logo_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
    raise exception 'Organization logos must be uploaded to the organization''s own folder'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger organizations_guard_write
  before insert or update on public.organizations
  for each row execute function private.guard_organization_write();

-- The owner is the first member. Runs as definer so the row exists before RLS
-- checks on later statements.
create or replace function private.add_organization_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.organization_members (organization_id, user_id, role, added_by)
  values (new.id, new.owner_id, 'owner', new.owner_id)
  on conflict (organization_id, user_id) do update set role = 'owner';
  return null;
end;
$$;

create trigger organizations_add_owner
  after insert on public.organizations
  for each row execute function private.add_organization_owner();

-- Admin moderation trail and owner notices (suspend / restore / edit / delete
-- by someone who doesn't manage the organization).
create or replace function private.audit_organization_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.organizations := case when tg_op = 'DELETE' then old else new end;
  v_member boolean;
begin
  if auth.uid() is null then
    return null;
  end if;
  v_member := exists (select 1 from public.organization_members m
                      where m.organization_id = v_row.id and m.user_id = auth.uid());
  if tg_op = 'DELETE' then
    -- Skip account deletion cascades (the owner is gone) and the owner's own delete.
    if not v_member and old.owner_id is distinct from auth.uid()
       and exists (select 1 from public.profiles p where p.id = old.owner_id) then
      perform private.write_audit(old.university_id, 'organization.deleted', 'organizations',
        old.id::text, jsonb_build_object('name', old.name, 'owner_id', old.owner_id));
      perform private.notify(old.owner_id, 'account', 'Organization removed',
        format('%s was removed by a University Admin.', old.name),
        jsonb_build_object('route', '/profile'));
    end if;
    return null;
  end if;

  if new.status is distinct from old.status then
    perform private.write_audit(new.university_id,
      case when new.status = 'suspended' then 'organization.suspended' else 'organization.restored' end,
      'organizations', new.id::text,
      jsonb_build_object('name', new.name, 'owner_id', new.owner_id, 'reason', new.suspended_reason));
    perform private.notify(new.owner_id, 'account',
      case when new.status = 'suspended' then 'Organization suspended' else 'Organization restored' end,
      case when new.status = 'suspended'
           then format('%s is hidden from campus: %s', new.name, new.suspended_reason)
           else format('%s is visible on campus again.', new.name) end,
      jsonb_build_object('route', '/organizations/' || new.id::text));
  elsif not v_member
        and to_jsonb(new) - 'updated_at' - 'follower_count' is distinct from to_jsonb(old) - 'updated_at' - 'follower_count' then
    perform private.write_audit(new.university_id, 'organization.edited', 'organizations',
      new.id::text, jsonb_build_object('name', new.name, 'owner_id', new.owner_id));
  end if;
  return null;
end;
$$;

create trigger organizations_audit
  after update or delete on public.organizations
  for each row execute function private.audit_organization_change();

-- Renaming keeps the organizer label on the organization's events current.
create or replace function private.sync_organization_host_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.events set host_name = new.name
  where organization_id = new.id and host_name is distinct from new.name;
  return null;
end;
$$;

create trigger organizations_sync_host_name
  after update of name on public.organizations
  for each row when (new.name is distinct from old.name)
  execute function private.sync_organization_host_name();

-- The event moderation audit ignores organizer-label syncs.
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
  elsif to_jsonb(new) - 'updated_at' - 'going_count' - 'host_name'
        is distinct from to_jsonb(old) - 'updated_at' - 'going_count' - 'host_name' then
    perform private.write_audit(new.university_id, 'event.edited', 'events', new.id::text,
      jsonb_build_object('title', new.title, 'created_by', new.created_by));
  end if;
  return null;
end;
$$;

-- Officers: only remove (owner/admin removes anyone but the owner; an officer may leave).
create or replace function private.guard_organization_member_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return coalesce(new, old);
  end if;
  raise exception 'Use add_organization_officer to add officers' using errcode = '42501';
end;
$$;

create trigger organization_members_guard_write
  before insert or update on public.organization_members
  for each row execute function private.guard_organization_member_change();

-- Follower counts (definer, so followers don't need write access to organizations).
create or replace function private.maintain_follower_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.organizations set follower_count = follower_count + 1 where id = new.organization_id;
  else
    update public.organizations set follower_count = greatest(follower_count - 1, 0)
    where id = old.organization_id;
  end if;
  return null;
end;
$$;

create trigger organization_followers_count
  after insert or delete on public.organization_followers
  for each row execute function private.maintain_follower_count();

-- §44 rate limiting on follows (protects notification fan-out abuse).
create or replace function private.guard_follow()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  new.created_at := now();
  if (select count(*) from public.organization_followers
      where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'You''re following organizations too quickly. Try again later.' using errcode = '54000';
  end if;
  return new;
end;
$$;

create trigger organization_followers_guard
  before insert on public.organization_followers
  for each row execute function private.guard_follow();

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.organization_followers enable row level security;
revoke all on public.organizations from anon;
revoke all on public.organization_members from anon;
revoke all on public.organization_followers from anon;

create policy "Members see organizations they may see; managers see theirs"
  on public.organizations for select to authenticated
  using (
    (status = 'active'
     and (select private.has_permission('events.view', university_id))
     and (kind = 'university' or (select private.viewer_sees_member_events())))
    or owner_id = (select auth.uid())
    or (select private.can_manage_org(id))
  );

create policy "Active Members and admins create organizations"
  on public.organizations for insert to authenticated
  with check (
    university_id = (select private.current_university_id())
    and owner_id = (select auth.uid())
    and (select private.has_permission('organizations.manage_own', university_id))
  );

create policy "Managers edit their organization"
  on public.organizations for update to authenticated
  using ((select private.can_manage_org(id)))
  with check ((select private.can_manage_org(id)));

create policy "Owners and admins delete organizations"
  on public.organizations for delete to authenticated
  using ((select private.is_org_owner(id)));

create policy "Officer lists are visible with the organization"
  on public.organization_members for select to authenticated
  using ((select private.can_view_org(organization_id)));

create policy "Owners remove officers; officers can leave"
  on public.organization_members for delete to authenticated
  using (role = 'officer'
         and (user_id = (select auth.uid()) or (select private.is_org_owner(organization_id))));

create policy "Members see their own follows"
  on public.organization_followers for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Members follow organizations they can see"
  on public.organization_followers for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.organizations o
                where o.id = organization_id and o.status = 'active'
                  and private.has_permission('events.view', o.university_id)
                  and (o.kind = 'university' or private.viewer_sees_member_events()))
  );

create policy "Members unfollow"
  on public.organization_followers for delete to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- RPCs
-- -----------------------------------------------------------------------------

-- Add an officer by username. They must be a verified Active Member (or
-- University Admin) at the organization's university. Up to 10 officers.
create or replace function public.add_organization_officer(p_organization_id uuid, p_username text)
returns public.organization_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org public.organizations;
  v_user public.profiles;
  v_row public.organization_members;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_org from public.organizations where id = p_organization_id for update;
  if not found or not private.is_org_owner(p_organization_id) then
    raise exception 'Only the organization''s owner can add officers' using errcode = '42501';
  end if;
  select * into v_user from public.profiles
  where username = ltrim(btrim(coalesce(p_username, '')), '@')::extensions.citext;
  if not found or v_user.university_id is distinct from v_org.university_id
     or v_user.verification_status <> 'verified' then
    raise exception 'No verified member with that username at your university' using errcode = 'P0002';
  end if;
  if not private.user_has_role_permission(v_user.id, 'organizations.manage_own', v_org.university_id) then
    raise exception 'Officers must be approved Active Members' using errcode = '23514';
  end if;
  if exists (select 1 from public.organization_members
             where organization_id = v_org.id and user_id = v_user.id) then
    raise exception '% already manages this organization', v_user.display_name using errcode = '23505';
  end if;
  if (select count(*) from public.organization_members where organization_id = v_org.id) >= 11 then
    raise exception 'An organization can have up to 10 officers' using errcode = '54000';
  end if;

  insert into public.organization_members (organization_id, user_id, role, added_by)
  values (v_org.id, v_user.id, 'officer', auth.uid())
  returning * into v_row;

  perform private.write_audit(v_org.university_id, 'organization.officer_added',
    'organization_members', v_org.id::text,
    jsonb_build_object('organization', v_org.name, 'officer_id', v_user.id));
  perform private.notify(v_user.id, 'account', 'You’re an officer',
    format('You can now manage %s on Get Active.', v_org.name),
    jsonb_build_object('route', '/organizations/' || v_org.id::text));
  return v_row;
end;
$$;

revoke all on function public.add_organization_officer(uuid, text) from public, anon;
grant execute on function public.add_organization_officer(uuid, text) to authenticated;

-- Officer list with names (profiles are already visible to same-campus
-- members; this joins them in one call and respects can_view_org).
create or replace function public.organization_officers(p_organization_id uuid)
returns table (user_id uuid, role text, display_name text, username text, avatar_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, m.role, p.display_name, p.username::text, p.avatar_path
  from public.organization_members m
  join public.profiles p on p.id = m.user_id
  where m.organization_id = p_organization_id
    and private.can_view_org(p_organization_id)
  order by (m.role = 'owner') desc, p.display_name;
$$;

revoke all on function public.organization_officers(uuid) from public, anon;
grant execute on function public.organization_officers(uuid) to authenticated;

-- Organizations the signed-in user manages (for the "Hosted by" picker).
create or replace function public.my_organizations()
returns setof public.organizations
language sql
stable
security definer
set search_path = ''
as $$
  select o.* from public.organizations o
  where o.university_id = private.current_university_id()
    and private.can_manage_org(o.id)
    and exists (select 1 from public.organization_members m
                where m.organization_id = o.id and m.user_id = auth.uid())
  order by o.name;
$$;

revoke all on function public.my_organizations() from public, anon;
grant execute on function public.my_organizations() to authenticated;

-- Directory search (SECURITY INVOKER: organizations RLS applies).
create or replace function public.search_organizations(
  p_query text default null,
  p_category text default null,
  p_following boolean default false,
  p_limit integer default 20,
  p_offset integer default 0
)
returns setof public.organizations
language sql
stable
security invoker
set search_path = ''
as $$
  select o.* from public.organizations o
  where o.university_id = (select private.current_university_id())
    and o.status = 'active'
    and (p_category is null or o.category = p_category)
    and (coalesce(btrim(p_query), '') = ''
         or o.name ilike private.like_pattern(p_query)
         or o.description ilike private.like_pattern(p_query))
    and (not coalesce(p_following, false)
         or exists (select 1 from public.organization_followers f
                    where f.organization_id = o.id and f.user_id = (select auth.uid())))
  order by o.follower_count desc, o.name, o.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.search_organizations(text, text, boolean, integer, integer) from public, anon;
grant execute on function public.search_organizations(text, text, boolean, integer, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- Events hosted by organizations: same rules as 1400 plus organization_id
-- (managers only, active organization, same university; can't change later).
-- -----------------------------------------------------------------------------
create or replace function private.guard_event_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_recent integer;
  v_bad_tag text;
  v_org public.organizations;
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
    new.host_kind := case when private.is_school_host(auth.uid(), new.university_id)
                          then 'university'::public.event_host_kind else 'member' end;
    if new.organization_id is not null then
      select * into v_org from public.organizations where id = new.organization_id;
      if not found or v_org.university_id <> new.university_id
         or not private.can_manage_org(new.organization_id) then
        raise exception 'You can only host events for organizations you manage' using errcode = '42501';
      end if;
      if v_org.status <> 'active' then
        raise exception 'This organization is suspended and can''t host events' using errcode = '23514';
      end if;
      new.host_name := v_org.name;
    end if;
  else
    if new.created_by is distinct from old.created_by
       or new.university_id is distinct from old.university_id
       or new.going_count is distinct from old.going_count
       or new.host_name is distinct from old.host_name
       or new.host_kind is distinct from old.host_kind
       or new.organization_id is distinct from old.organization_id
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
    if old.status = 'draft' and new.status = 'published' and new.organization_id is not null
       and exists (select 1 from public.organizations o
                   where o.id = new.organization_id and o.status <> 'active') then
      raise exception 'This organization is suspended and can''t publish events' using errcode = '23514';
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
  new.ticket_url := nullif(btrim(coalesce(new.ticket_url, '')), '');
  if new.ticket_url is not null and (
       char_length(new.ticket_url) > 500
       or new.ticket_url !~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$') then
    raise exception 'Ticket links must be a full https:// web address (up to 500 characters)'
      using errcode = '23514';
  end if;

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

-- Followers hear about an organization's newly published events.
create or replace function private.notify_organization_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_org public.organizations;
begin
  if new.organization_id is null or new.status <> 'published'
     or (tg_op = 'UPDATE' and old.status <> 'draft') then
    return null;
  end if;
  select * into v_org from public.organizations where id = new.organization_id;
  if not found or v_org.status <> 'active' then
    return null;
  end if;
  for r in
    select f.user_id from public.organization_followers f
    where f.organization_id = v_org.id
      and f.user_id is distinct from new.created_by
      and private.event_audience_allows(f.user_id, new.university_id, new.host_kind, new.created_by)
      and private.org_audience_allows(f.user_id, v_org.id)
  loop
    perform private.notify(r.user_id, 'organizations', 'New from ' || v_org.name,
      new.title || ' · ' || private.format_event_time(new.starts_at, new.university_id),
      jsonb_build_object('route', '/events/' || new.id::text, 'event_id', new.id,
                         'organization_id', v_org.id));
  end loop;
  return null;
end;
$$;

create trigger events_notify_organization_followers
  after insert or update of status on public.events
  for each row execute function private.notify_organization_event();

-- -----------------------------------------------------------------------------
-- Approved Active Member application → first organization profile
-- -----------------------------------------------------------------------------
create or replace function private.organization_category_for(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_text ~* '(greek|frat|soror|divine nine|nphc)' then 'greek_life'
    when p_text ~* '(sport|athlet|recreat|fitness|intramural|dance team|step)' then 'sports_recreation'
    when p_text ~* '(art|music|dance|theat|film|culture|poetry|choir|band)' then 'arts_culture'
    when p_text ~* '(academ|professional|career|honor|stem|business club|pre-?law|pre-?med)' then 'academic_professional'
    when p_text ~* '(service|volunt|communit|outreach)' then 'service_community'
    when p_text ~* '(faith|church|ministr|gospel|spiritual|relig)' then 'faith_spiritual'
    when p_text ~* '(promot|party|entertain|dj|event)' then 'entertainment_promoter'
    when p_text ~* '(vendor|business|food|shop|brand|barber|hair|nail)' then 'business_vendor'
    when p_text ~* '(club|organi[sz]ation|association|council|government|society)' then 'student_organization'
    else 'other'
  end;
$$;

create or replace function private.create_organization_from_application()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'approved' or old.status = 'approved' then
    return null;
  end if;
  if exists (select 1 from public.organizations where owner_id = new.applicant_id) then
    return null;
  end if;
  insert into public.organizations (university_id, owner_id, name, category, description,
                                    contact_email, kind)
  values (new.university_id, new.applicant_id, btrim(left(new.organization_name, 80)),
          private.organization_category_for(new.organization_category),
          left(new.description, 2000), new.contact_email, 'member')
  on conflict do nothing;
  return null;
end;
$$;

create trigger active_member_applications_create_organization
  after update of status on public.active_member_applications
  for each row execute function private.create_organization_from_application();

-- Backfill for approved Active Members (no-op on an empty database).
insert into public.organizations (university_id, owner_id, name, category, description, contact_email, kind)
select distinct on (a.applicant_id)
       a.university_id, a.applicant_id, btrim(left(a.organization_name, 80)),
       private.organization_category_for(a.organization_category), left(a.description, 2000),
       a.contact_email, 'member'
from public.active_member_applications a
join public.profiles p on p.id = a.applicant_id and p.account_type = 'active_member'
where a.status = 'approved'
  and not exists (select 1 from public.organizations o where o.owner_id = a.applicant_id)
order by a.applicant_id, a.reviewed_at desc nulls last
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Logos: private bucket, <university_id>/<organization_id>/<file>.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('organization-logos', 'organization-logos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_manage_org_folder(p_university text, p_org text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id::text = p_org and o.university_id::text = p_university
      and private.can_manage_org(o.id)
  );
$$;

create or replace function private.can_view_org_folder(p_university text, p_org text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id::text = p_org and o.university_id::text = p_university
      and private.can_view_org(o.id)
  );
$$;

revoke all on function private.can_manage_org_folder(text, text) from public;
revoke all on function private.can_view_org_folder(text, text) from public;
grant execute on function private.can_manage_org_folder(text, text) to authenticated;
grant execute on function private.can_view_org_folder(text, text) to authenticated;

create policy "Organization managers upload logos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'organization-logos'
    and array_length(storage.foldername(name), 1) = 2
    and (select private.can_manage_org_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Organization managers replace logos"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'organization-logos'
    and (select private.can_manage_org_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  )
  with check (
    bucket_id = 'organization-logos'
    and (select private.can_manage_org_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Organization managers delete logos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'organization-logos'
    and (select private.can_manage_org_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Members see logos of organizations they can see"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'organization-logos'
    and (select private.can_view_org_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

-- -----------------------------------------------------------------------------
-- Campus search: organizations join events and Active Members (spec §33).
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
             else 'Organization' end
             || ' · ' || o.follower_count || case when o.follower_count = 1 then ' follower' else ' followers' end,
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
      and (p.display_name ilike v_pattern
           or p.username::text ilike v_pattern
           or org.organization_name ilike v_pattern)
  ) r
  order by r.grp, r.sort_time nulls last, r.sort_name, r.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Trigger functions are not callable directly.
revoke all on function private.guard_organization_write() from public;
revoke all on function private.add_organization_owner() from public;
revoke all on function private.audit_organization_change() from public;
revoke all on function private.sync_organization_host_name() from public;
revoke all on function private.guard_organization_member_change() from public;
revoke all on function private.maintain_follower_count() from public;
revoke all on function private.guard_follow() from public;
revoke all on function private.notify_organization_event() from public;
revoke all on function private.create_organization_from_application() from public;
