-- =============================================================================
-- 0500: Covering indexes for foreign keys flagged by the Supabase performance
-- advisor (unindexed_foreign_keys). These do not change security or behavior;
-- they keep ON DELETE / join checks from scanning the referencing table.
--
-- Unused-index INFO findings are expected on a fresh database and are left in
-- place. Multiple permissive RLS policies are intentional (OR of distinct
-- access paths) and are not collapsed here.
-- =============================================================================

create index role_permissions_permission_idx
  on public.role_permissions (permission);

create index university_admins_granted_by_idx
  on public.university_admins (granted_by);

create index university_admins_revoked_by_idx
  on public.university_admins (revoked_by);

create index user_permission_grants_university_id_idx
  on public.user_permission_grants (university_id);

create index user_permission_grants_permission_idx
  on public.user_permission_grants (permission);

create index user_permission_grants_granted_by_idx
  on public.user_permission_grants (granted_by);

create index user_permission_grants_revoked_by_idx
  on public.user_permission_grants (revoked_by);

create index active_member_applications_reviewer_id_idx
  on public.active_member_applications (reviewer_id);
