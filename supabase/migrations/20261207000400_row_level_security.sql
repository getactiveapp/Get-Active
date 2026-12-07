-- =============================================================================
-- 0400: Row Level Security for every Phase 1 table.
--
-- Default deny: RLS is enabled on every table, and access exists only where a
-- policy below grants it. Permission checks call private.has_permission(), which
-- reads the backend RBAC tables, so hiding a button in the app is never the only
-- protection (spec §16, §47).
-- =============================================================================

alter table public.universities              enable row level security;
alter table public.university_email_domains  enable row level security;
alter table public.profiles                  enable row level security;
alter table public.university_admins         enable row level security;
alter table public.permissions               enable row level security;
alter table public.role_permissions          enable row level security;
alter table public.user_permission_grants    enable row level security;
alter table public.active_member_applications enable row level security;
alter table public.audit_log                 enable row level security;

-- Belt and braces: anonymous clients get nothing except the university picker.
revoke all on all tables in schema public from anon;
grant select on public.universities, public.university_email_domains to anon;

-- -----------------------------------------------------------------------------
-- universities: public directory of active universities (needed at sign-up);
-- settings are managed by that university's admins. Creating universities is a
-- platform operation done with the service role.
-- -----------------------------------------------------------------------------
create policy "Active universities are visible to everyone"
  on public.universities for select
  to anon, authenticated
  using (is_active);

create policy "Admins can see their university even when inactive"
  on public.universities for select
  to authenticated
  using (private.is_university_admin(id));

create policy "University admins manage their university settings"
  on public.universities for update
  to authenticated
  using (private.has_permission('university.manage_settings', id))
  with check (private.has_permission('university.manage_settings', id));

create policy "Email domains of active universities are visible"
  on public.university_email_domains for select
  to anon, authenticated
  using (exists (select 1 from public.universities u where u.id = university_id and u.is_active));

create policy "University admins manage email domains"
  on public.university_email_domains for all
  to authenticated
  using (private.has_permission('university.manage_settings', university_id))
  with check (private.has_permission('university.manage_settings', university_id));

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
create policy "Users can read their own profile"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()));

-- Strict data separation (§46): verified members only see verified members of
-- their own university. Unverified accounts see no one else.
create policy "Verified members can read profiles at their university"
  on public.profiles for select
  to authenticated
  using (
    verification_status = 'verified'
    and university_id = (select private.current_university_id())
    and private.has_permission('posts.view', university_id)
  );

create policy "University admins can read all profiles at their university"
  on public.profiles for select
  to authenticated
  using (private.has_permission('users.manage', university_id));

-- Column-level protections for privileged fields live in private.guard_profile_update().
create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "University admins can update profiles at their university"
  on public.profiles for update
  to authenticated
  using (private.has_permission('users.manage', university_id))
  with check (private.has_permission('users.manage', university_id));

-- No INSERT policy: profiles are created by the auth.users trigger only.
-- No DELETE policy: account deletion (store requirement, §55) will be an Edge
-- Function that deletes the auth user and cascades.

-- -----------------------------------------------------------------------------
-- university_admins
-- -----------------------------------------------------------------------------
create policy "Users can see their own admin assignments"
  on public.university_admins for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Admins can see admin assignments at their university"
  on public.university_admins for select
  to authenticated
  using (private.has_permission('roles.manage', university_id));

create policy "Admins can appoint admins at their university"
  on public.university_admins for insert
  to authenticated
  with check (
    private.has_permission('roles.manage', university_id)
    and granted_by = (select auth.uid())
    and revoked_at is null
  );

create policy "Admins can revoke admin assignments at their university"
  on public.university_admins for update
  to authenticated
  using (private.has_permission('roles.manage', university_id))
  with check (private.has_permission('roles.manage', university_id));

-- -----------------------------------------------------------------------------
-- permissions / role_permissions: read-only catalog. Changes ship as migrations.
-- -----------------------------------------------------------------------------
create policy "Signed-in users can read the permission catalog"
  on public.permissions for select
  to authenticated
  using (true);

create policy "Signed-in users can read role permissions"
  on public.role_permissions for select
  to authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- user_permission_grants
-- -----------------------------------------------------------------------------
create policy "Users can see their own permission grants"
  on public.user_permission_grants for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Admins can see grants at their university"
  on public.user_permission_grants for select
  to authenticated
  using (private.has_permission('roles.manage', university_id));

create policy "Admins can grant permissions at their university"
  on public.user_permission_grants for insert
  to authenticated
  with check (
    private.has_permission('roles.manage', university_id)
    and granted_by = (select auth.uid())
    and revoked_at is null
  );

create policy "Admins can revoke grants at their university"
  on public.user_permission_grants for update
  to authenticated
  using (private.has_permission('roles.manage', university_id))
  with check (private.has_permission('roles.manage', university_id));

-- -----------------------------------------------------------------------------
-- active_member_applications
-- -----------------------------------------------------------------------------
create policy "Applicants can read their own applications"
  on public.active_member_applications for select
  to authenticated
  using (applicant_id = (select auth.uid()));

create policy "Authorized reviewers can read applications at their university"
  on public.active_member_applications for select
  to authenticated
  using (private.has_permission('applications.review_active_member', university_id));

-- Verified members (not already Active Members) apply at their own university.
create policy "Verified members can apply at their university"
  on public.active_member_applications for insert
  to authenticated
  with check (
    applicant_id = (select auth.uid())
    and status = 'pending'
    and reviewer_id is null
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.university_id = active_member_applications.university_id
        and p.verification_status = 'verified'
        and p.account_type <> 'active_member'
    )
  );

-- Editing / withdrawing a pending application; field-level rules in the trigger.
-- Approval and rejection go through public.review_active_member_application().
create policy "Applicants can edit or withdraw their pending application"
  on public.active_member_applications for update
  to authenticated
  using (applicant_id = (select auth.uid()) and status = 'pending')
  with check (applicant_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- audit_log: read-only for authorized admins; written only by definer functions.
-- -----------------------------------------------------------------------------
create policy "Authorized admins can read their university audit log"
  on public.audit_log for select
  to authenticated
  using (private.has_permission('audit_log.view', university_id));

revoke insert, update, delete, truncate on public.audit_log from authenticated, anon;
revoke update, delete, truncate on public.permissions, public.role_permissions from authenticated;
revoke insert on public.profiles from authenticated;
