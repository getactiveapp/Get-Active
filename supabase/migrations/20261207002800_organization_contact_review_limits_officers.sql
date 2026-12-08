-- =============================================================================
-- 2800: Phase 6 follow-up — Jalen's answers (2026-12-08):
--
--   1. Contact approval: an organization's contact details (email, phone,
--      website, Instagram) need University Admin approval before they're public.
--      Until approved only the organization's managers and admins see them.
--      They move from public.organizations into public.organization_contacts
--      (own RLS), so unapproved details can't be read through the organizations
--      row. Edits to approved details go back to pending. Admins approve or
--      reject (reject needs a reason); decisions are audited and the owner is
--      notified.
--   2. Officers moderate all of their organization's events: edit, cancel,
--      delete drafts, check-in areas, event images, and see the going list and
--      attendance.
--   3. Limits: an Active Member owns 1 organization, with up to 5 officers
--      besides the owner. Admin-created school organizations aren't limited.
--      The numbers live in public.university_organization_limits (per
--      university) with optional per-person overrides in
--      public.organization_limit_overrides (for a future paid Active Member
--      tier; no subscription is built).
--   4. Faculty and Staff can be added as officers (shown as "Advisor") as well
--      as Active Members. Students without Active Member status and Alumni
--      (including Active Alum) can't.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 3. Configurable organization limits
-- -----------------------------------------------------------------------------
create table public.university_organization_limits (
  university_id        uuid primary key references public.universities (id) on delete cascade,
  max_organizations_per_active_member integer not null default 1
                         check (max_organizations_per_active_member between 1 and 100),
  max_officers_per_organization integer not null default 5
                         check (max_officers_per_organization between 0 and 100),
  updated_at           timestamptz not null default now()
);
comment on table public.university_organization_limits is
  'Per-university limits: organizations an Active Member may own, and officers per organization besides the owner. School organizations created by admins are exempt.';

create table public.organization_limit_overrides (
  university_id     uuid not null references public.universities (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  max_organizations integer check (max_organizations between 1 and 100),
  max_officers      integer check (max_officers between 0 and 100),
  note              text check (char_length(note) <= 300),
  updated_at        timestamptz not null default now(),
  primary key (university_id, user_id)
);
comment on table public.organization_limit_overrides is
  'Per-person overrides of the university organization limits, for a future paid Active Member tier. Nothing writes here yet.';

create trigger university_organization_limits_set_updated_at
  before update on public.university_organization_limits
  for each row execute function private.set_updated_at();
create trigger organization_limit_overrides_set_updated_at
  before update on public.organization_limit_overrides
  for each row execute function private.set_updated_at();

insert into public.university_organization_limits (university_id)
select id from public.universities
on conflict do nothing;

create or replace function private.add_university_organization_limits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.university_organization_limits (university_id) values (new.id)
  on conflict do nothing;
  return null;
end;
$$;
create trigger universities_add_organization_limits
  after insert on public.universities
  for each row execute function private.add_university_organization_limits();

-- Effective limits for a person: their override, else the university default.
create or replace function private.organization_limits(p_university_id uuid, p_user_id uuid)
returns table (max_organizations integer, max_officers integer)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(ov.max_organizations, l.max_organizations_per_active_member, 1),
         coalesce(ov.max_officers, l.max_officers_per_organization, 5)
  from (select 1) one
  left join public.university_organization_limits l on l.university_id = p_university_id
  left join public.organization_limit_overrides ov
    on ov.university_id = p_university_id and ov.user_id = p_user_id;
$$;
revoke all on function private.organization_limits(uuid, uuid) from public;
grant execute on function private.organization_limits(uuid, uuid) to authenticated;

alter table public.university_organization_limits enable row level security;
alter table public.organization_limit_overrides enable row level security;
revoke all on public.university_organization_limits from anon;
revoke all on public.organization_limit_overrides from anon;

create policy "Members see their university's organization limits"
  on public.university_organization_limits for select to authenticated
  using (university_id = (select private.current_university_id())
         or (select private.is_university_admin(university_id)));
create policy "University Admins change their university's organization limits"
  on public.university_organization_limits for update to authenticated
  using ((select private.is_university_admin(university_id)))
  with check ((select private.is_university_admin(university_id)));

create policy "Members see their own limit overrides; admins see theirs"
  on public.organization_limit_overrides for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_university_admin(university_id)));
create policy "University Admins manage limit overrides"
  on public.organization_limit_overrides for all to authenticated
  using ((select private.is_university_admin(university_id)))
  with check ((select private.is_university_admin(university_id)));

-- Limits that apply to the signed-in user (for the app's copy).
create or replace function public.my_organization_limits()
returns table (max_organizations integer, max_officers integer)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.organization_limits(private.current_university_id(), auth.uid())
  where auth.uid() is not null;
$$;
revoke all on function public.my_organization_limits() from public, anon;
grant execute on function public.my_organization_limits() to authenticated;

-- -----------------------------------------------------------------------------
-- 1. Contact details with admin approval
-- -----------------------------------------------------------------------------
create table public.organization_contacts (
  organization_id  uuid primary key references public.organizations (id) on delete cascade,
  university_id    uuid not null references public.universities (id) on delete cascade,
  contact_email    extensions.citext
                     check (char_length(contact_email) <= 254
                            and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contact_phone    text check (contact_phone ~ '^\+?[0-9][0-9 ().-]{6,19}$'),
  website_url      text check (char_length(website_url) <= 300
                               and website_url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'),
  instagram_handle text check (instagram_handle ~ '^[A-Za-z0-9._]{1,30}$'),
  status           text not null default 'pending'
                     check (status in ('pending', 'approved', 'rejected')),
  submitted_by     uuid references public.profiles (id) on delete set null,
  submitted_at     timestamptz not null default now(),
  reviewed_by      uuid references public.profiles (id) on delete set null,
  reviewed_at      timestamptz,
  review_reason    text check (char_length(review_reason) <= 300),
  updated_at       timestamptz not null default now(),
  constraint organization_contacts_not_empty check (
    contact_email is not null or contact_phone is not null
    or website_url is not null or instagram_handle is not null)
);

comment on table public.organization_contacts is
  'Organization contact details. Public only when status = approved (University Admin review); otherwise only the organization''s managers and admins see them.';

create index organization_contacts_pending_idx
  on public.organization_contacts (university_id, submitted_at) where status = 'pending';

create trigger organization_contacts_set_updated_at
  before update on public.organization_contacts
  for each row execute function private.set_updated_at();

-- Move existing contact details over. They were self-published before this
-- migration, so they start pending and need approval like new ones.
insert into public.organization_contacts (organization_id, university_id, contact_email,
                                          contact_phone, website_url, instagram_handle,
                                          submitted_by)
select o.id, o.university_id, o.contact_email, o.contact_phone, o.website_url, o.instagram_handle,
       o.owner_id
from public.organizations o
where o.contact_email is not null or o.contact_phone is not null
   or o.website_url is not null or o.instagram_handle is not null;

alter table public.organizations
  drop column contact_email,
  drop column contact_phone,
  drop column website_url,
  drop column instagram_handle;

-- Organization write rules without the contact columns; the ownership limit
-- comes from the configurable limits (section 3).
create or replace function private.guard_organization_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_owned integer;
  v_admin boolean;
  v_limit integer;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  v_admin := private.is_university_admin(new.university_id);

  if tg_op = 'INSERT' then
    new.owner_id := auth.uid();
    new.status := 'active';
    new.suspended_reason := null;
    new.suspended_at := null;
    new.kind := case when v_admin then 'university'::public.event_host_kind
                     else 'member'::public.event_host_kind end;
    -- School organizations created by a University Admin aren't limited.
    if new.kind = 'member' then
      perform 1 from public.profiles where id = auth.uid() for update;
      v_limit := (private.organization_limits(new.university_id, auth.uid())).max_organizations;
      select count(*) into v_owned from public.organizations
      where owner_id = auth.uid() and kind = 'member';
      if v_owned >= v_limit then
        raise exception 'You can own up to % organization%', v_limit,
          case when v_limit = 1 then '' else 's' end using errcode = '54000';
      end if;
    end if;
  else
    if new.owner_id is distinct from old.owner_id
       or new.university_id is distinct from old.university_id
       or new.kind is distinct from old.kind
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
  if new.logo_path is not null
     and new.logo_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
    raise exception 'Organization logos must be uploaded to the organization''s own folder'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Approved Active Member application → first organization profile, now with
-- the application's contact email stored as pending contact details.
create or replace function private.create_organization_from_application()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
begin
  if new.status <> 'approved' or old.status = 'approved' then
    return null;
  end if;
  if exists (select 1 from public.organizations where owner_id = new.applicant_id) then
    return null;
  end if;
  insert into public.organizations (university_id, owner_id, name, category, description, kind)
  values (new.university_id, new.applicant_id, btrim(left(new.organization_name, 80)),
          private.organization_category_for(new.organization_category),
          left(new.description, 2000), 'member')
  on conflict do nothing
  returning id into v_org_id;
  if v_org_id is not null and nullif(btrim(coalesce(new.contact_email::text, '')), '') is not null then
    insert into public.organization_contacts (organization_id, university_id, contact_email,
                                              submitted_by, status)
    values (v_org_id, new.university_id, new.contact_email, new.applicant_id, 'pending')
    on conflict do nothing;
  end if;
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Officers: Active Members, Faculty and Staff (advisors)
-- -----------------------------------------------------------------------------

-- Verified Active Member, Faculty or Staff at the university, or a University Admin.
create or replace function private.is_eligible_org_officer(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.user_roles(p_user_id, p_university_id) r(role)
    where r.role in ('active_member', 'faculty', 'staff', 'university_admin')
  );
$$;
revoke all on function private.is_eligible_org_officer(uuid, uuid) from public;
grant execute on function private.is_eligible_org_officer(uuid, uuid) to authenticated;

-- Owner or officer who is still eligible, or a University Admin.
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
               and exists (select 1 from public.organization_members m
                           where m.organization_id = o.id and m.user_id = auth.uid())))
  );
$$;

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
               and private.is_eligible_org_officer(auth.uid(), o.university_id)))
  );
$$;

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
  v_limit integer;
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
  if not private.is_eligible_org_officer(v_user.id, v_org.university_id) then
    raise exception 'Officers must be Active Members, Faculty or Staff' using errcode = '23514';
  end if;
  if exists (select 1 from public.organization_members
             where organization_id = v_org.id and user_id = v_user.id) then
    raise exception '% already manages this organization', v_user.display_name using errcode = '23505';
  end if;
  -- Officer limit (besides the owner) from the configurable limits, based on
  -- the owner's limit. School organizations created by admins aren't limited.
  if v_org.kind = 'member' then
    v_limit := (private.organization_limits(v_org.university_id, v_org.owner_id)).max_officers;
    if (select count(*) from public.organization_members
        where organization_id = v_org.id and role = 'officer') >= v_limit then
      raise exception 'An organization can have up to % officer% besides the owner', v_limit,
        case when v_limit = 1 then '' else 's' end using errcode = '54000';
    end if;
  end if;

  insert into public.organization_members (organization_id, user_id, role, added_by)
  values (v_org.id, v_user.id, 'officer', auth.uid())
  returning * into v_row;

  perform private.write_audit(v_org.university_id, 'organization.officer_added',
    'organization_members', v_org.id::text,
    jsonb_build_object('organization', v_org.name, 'officer_id', v_user.id,
                       'account_type', v_user.account_type));
  perform private.notify(v_user.id, 'account', 'You’re an officer',
    format('You can now manage %s on Get Active.', v_org.name),
    jsonb_build_object('route', '/organizations/' || v_org.id::text));
  return v_row;
end;
$$;

-- Officer list with account type so the app can label Faculty / Staff "Advisor".
drop function public.organization_officers(uuid);
create function public.organization_officers(p_organization_id uuid)
returns table (user_id uuid, role text, display_name text, username text, avatar_path text,
               account_type public.account_type)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, m.role, p.display_name, p.username::text, p.avatar_path, p.account_type
  from public.organization_members m
  join public.profiles p on p.id = m.user_id
  where m.organization_id = p_organization_id
    and private.can_view_org(p_organization_id)
  order by (m.role = 'owner') desc, p.display_name;
$$;
revoke all on function public.organization_officers(uuid) from public, anon;
grant execute on function public.organization_officers(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Contact details: write rules, RLS, review
-- -----------------------------------------------------------------------------
create or replace function private.guard_organization_contact_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_org public.organizations;
  v_changed boolean;
begin
  select * into v_org from public.organizations where id = new.organization_id;
  if not found then
    -- Account deletion clears submitted_by / reviewed_by (on delete set null).
    return new;
  end if;
  new.university_id := v_org.university_id;

  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if not private.can_manage_org(new.organization_id) then
    raise exception 'Only the organization''s managers can change its contact details'
      using errcode = '42501';
  end if;

  new.contact_email := nullif(btrim(coalesce(new.contact_email::text, '')), '');
  new.contact_phone := nullif(btrim(coalesce(new.contact_phone, '')), '');
  new.website_url := nullif(btrim(coalesce(new.website_url, '')), '');
  new.instagram_handle := nullif(ltrim(btrim(coalesce(new.instagram_handle, '')), '@'), '');

  if tg_op = 'INSERT' then
    v_changed := true;
  else
    if new.organization_id is distinct from old.organization_id then
      raise exception 'That contact field can''t be changed' using errcode = '42501';
    end if;
    v_changed := new.contact_email is distinct from old.contact_email
      or new.contact_phone is distinct from old.contact_phone
      or new.website_url is distinct from old.website_url
      or new.instagram_handle is distinct from old.instagram_handle;
    -- Clients can't approve their own contact details.
    if not v_changed and (new.status is distinct from old.status
        or new.reviewed_by is distinct from old.reviewed_by
        or new.reviewed_at is distinct from old.reviewed_at
        or new.review_reason is distinct from old.review_reason) then
      raise exception 'University Admins review contact details with review_organization_contact'
        using errcode = '42501';
    end if;
  end if;

  if v_changed then
    -- Any new or edited details need a fresh review.
    new.status := 'pending';
    new.submitted_by := auth.uid();
    new.submitted_at := now();
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.review_reason := null;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_organization_contact_write() from public;

create trigger organization_contacts_guard_write
  before insert or update on public.organization_contacts
  for each row execute function private.guard_organization_contact_write();

-- Audit submissions (and removals) of contact details.
create or replace function private.audit_organization_contact_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if auth.uid() is not null
       and exists (select 1 from public.organizations o where o.id = old.organization_id) then
      perform private.write_audit(old.university_id, 'organization.contact_removed',
        'organization_contacts', old.organization_id::text,
        jsonb_build_object('previous_status', old.status));
    end if;
    return null;
  end if;
  if tg_op = 'INSERT' or new.submitted_at is distinct from old.submitted_at then
    perform private.write_audit(new.university_id, 'organization.contact_submitted',
      'organization_contacts', new.organization_id::text,
      jsonb_build_object('status', new.status));
  end if;
  return null;
end;
$$;
revoke all on function private.audit_organization_contact_change() from public;

create trigger organization_contacts_audit
  after insert or update or delete on public.organization_contacts
  for each row execute function private.audit_organization_contact_change();

alter table public.organization_contacts enable row level security;
revoke all on public.organization_contacts from anon;

create policy "Approved contact details are public with the organization; managers see pending"
  on public.organization_contacts for select to authenticated
  using (
    (status = 'approved' and (select private.can_view_org(organization_id)))
    or (select private.can_manage_org(organization_id))
  );

create policy "Organization managers add contact details"
  on public.organization_contacts for insert to authenticated
  with check ((select private.can_manage_org(organization_id)));

create policy "Organization managers edit contact details"
  on public.organization_contacts for update to authenticated
  using ((select private.can_manage_org(organization_id)))
  with check ((select private.can_manage_org(organization_id)));

create policy "Organization managers remove contact details"
  on public.organization_contacts for delete to authenticated
  using ((select private.can_manage_org(organization_id)));

-- University Admin approves or rejects. Rejection needs a reason.
create or replace function public.review_organization_contact(
  p_organization_id uuid,
  p_approve boolean,
  p_reason text default null
)
returns public.organization_contacts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact public.organization_contacts;
  v_org public.organizations;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_org from public.organizations where id = p_organization_id;
  if not found or not private.is_university_admin(v_org.university_id) then
    raise exception 'Only University Admins review contact details' using errcode = '42501';
  end if;
  select * into v_contact from public.organization_contacts
  where organization_id = p_organization_id for update;
  if not found then
    raise exception 'This organization has no contact details to review' using errcode = 'P0002';
  end if;
  if not p_approve and v_reason is null then
    raise exception 'Give a reason for rejecting the contact details' using errcode = '23514';
  end if;
  if char_length(v_reason) > 300 then
    raise exception 'The reason can be up to 300 characters' using errcode = '23514';
  end if;

  update public.organization_contacts
  set status = case when p_approve then 'approved' else 'rejected' end,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_reason = v_reason
  where organization_id = p_organization_id
  returning * into v_contact;

  perform private.write_audit(v_org.university_id,
    case when p_approve then 'organization.contact_approved' else 'organization.contact_rejected' end,
    'organization_contacts', v_org.id::text,
    jsonb_build_object('organization', v_org.name, 'owner_id', v_org.owner_id, 'reason', v_reason));

  perform private.notify(v_org.owner_id, 'account',
    case when p_approve then 'Contact details approved' else 'Contact details not approved' end,
    case when p_approve
         then format('The contact details for %s are now shown on its page.', v_org.name)
         else format('The contact details for %s weren’t approved: %s', v_org.name, v_reason) end,
    jsonb_build_object('route', '/organizations/' || v_org.id::text));
  return v_contact;
end;
$$;
revoke all on function public.review_organization_contact(uuid, boolean, text) from public, anon;
grant execute on function public.review_organization_contact(uuid, boolean, text) to authenticated;

-- Pending contact reviews for University Admins.
create or replace function public.list_pending_organization_contacts()
returns table (
  organization_id uuid,
  organization_name text,
  contact_email text,
  contact_phone text,
  website_url text,
  instagram_handle text,
  submitted_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.organization_id, o.name, c.contact_email::text, c.contact_phone, c.website_url,
         c.instagram_handle, c.submitted_at
  from public.organization_contacts c
  join public.organizations o on o.id = c.organization_id
  where c.status = 'pending'
    and private.is_university_admin(c.university_id)
  order by c.submitted_at;
$$;
revoke all on function public.list_pending_organization_contacts() from public, anon;
grant execute on function public.list_pending_organization_contacts() to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Officers moderate all of their organization's events
-- -----------------------------------------------------------------------------
create or replace function private.is_org_event_manager(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_organization_id is not null and private.can_manage_org(p_organization_id);
$$;
revoke all on function private.is_org_event_manager(uuid) from public;
grant execute on function private.is_org_event_manager(uuid) to authenticated;

drop policy "Members see published events at their university" on public.events;
create policy "Members see published events at their university"
  on public.events for select to authenticated
  using (
    (status <> 'draft'
     and (select private.has_permission('events.view', university_id))
     and (host_kind = 'university' or (select private.viewer_sees_member_events())))
    or created_by = (select auth.uid())
    or (select private.has_permission('events.manage_any', university_id))
    or (organization_id is not null and (select private.can_manage_org(organization_id)))
  );

drop policy "Creators and admins edit events" on public.events;
create policy "Creators, organization officers and admins edit events"
  on public.events for update to authenticated
  using (
    (select private.can_manage_event(created_by, university_id))
    or (organization_id is not null and (select private.can_manage_org(organization_id)))
  )
  with check (
    (select private.can_manage_event(created_by, university_id))
    or (organization_id is not null and (select private.can_manage_org(organization_id)))
  );

drop policy "Creators delete drafts; admins delete any event" on public.events;
create policy "Creators and organization officers delete drafts; admins delete any event"
  on public.events for delete to authenticated
  using (
    (status = 'draft' and (
       (select private.can_manage_event(created_by, university_id))
       or (organization_id is not null and (select private.can_manage_org(organization_id)))))
    or (select private.has_permission('events.manage_any', university_id))
  );

-- Going list ("host list").
drop policy "Members see their own registrations; managers see their events'" on public.event_registrations;
create policy "Members see their own registrations; managers see their events'"
  on public.event_registrations for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.events e
      where e.id = event_id
        and ((select private.can_manage_event(e.created_by, e.university_id))
             or (e.organization_id is not null and (select private.can_manage_org(e.organization_id))))
    )
  );

-- Check-in areas.
drop policy "Hosts set check-in areas" on public.event_geofences;
create policy "Hosts set check-in areas"
  on public.event_geofences for insert to authenticated
  with check (exists (select 1 from public.events e
                      where e.id = event_id
                        and (private.can_manage_event(e.created_by, e.university_id)
                             or (e.organization_id is not null and private.can_manage_org(e.organization_id)))));

drop policy "Hosts change check-in areas" on public.event_geofences;
create policy "Hosts change check-in areas"
  on public.event_geofences for update to authenticated
  using (exists (select 1 from public.events e
                 where e.id = event_id
                   and (private.can_manage_event(e.created_by, e.university_id)
                        or (e.organization_id is not null and private.can_manage_org(e.organization_id)))))
  with check (exists (select 1 from public.events e
                      where e.id = event_id
                        and (private.can_manage_event(e.created_by, e.university_id)
                             or (e.organization_id is not null and private.can_manage_org(e.organization_id)))));

drop policy "Hosts remove check-in areas" on public.event_geofences;
create policy "Hosts remove check-in areas"
  on public.event_geofences for delete to authenticated
  using (exists (select 1 from public.events e
                 where e.id = event_id
                   and (private.can_manage_event(e.created_by, e.university_id)
                        or (e.organization_id is not null and private.can_manage_org(e.organization_id)))));

-- Attendance.
drop policy "Attendance is visible to the member, the host and authorized staff" on public.event_attendance;
create policy "Attendance is visible to the member, the host and authorized staff"
  on public.event_attendance for select to authenticated
  using (
    (user_id = (select auth.uid()) and private.has_permission('attendance.view_own', university_id))
    or (private.has_permission('attendance.view_own_events', university_id)
        and exists (select 1 from public.events e
                    where e.id = event_id
                      and (e.created_by = (select auth.uid())
                           or (e.organization_id is not null
                               and private.can_manage_org(e.organization_id)))))
    or private.has_permission('attendance.view_university', university_id)
  );

-- Event images.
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
      and (private.can_manage_event(e.created_by, e.university_id)
           or (e.organization_id is not null and private.can_manage_org(e.organization_id)))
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
      and ((e.status <> 'draft' and private.has_permission('events.view', e.university_id)
            and (e.host_kind = 'university' or private.viewer_sees_member_events()))
           or private.can_manage_event(e.created_by, e.university_id)
           or (e.organization_id is not null and private.can_manage_org(e.organization_id)))
  );
$$;

-- Officer limit for one organization (the owner's effective limit), for the
-- app's copy. Anyone who can see the organization can read it.
create or replace function public.organization_officer_limit(p_organization_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (private.organization_limits(o.university_id, o.owner_id)).max_officers
  from public.organizations o
  where o.id = p_organization_id and private.can_view_org(o.id);
$$;
revoke all on function public.organization_officer_limit(uuid) from public, anon;
grant execute on function public.organization_officer_limit(uuid) to authenticated;
