-- =============================================================================
-- 6600: Consolidate app_owners SELECT policies into a single permissive policy
--       to satisfy Supabase's multiple_permissive_policies performance advisor.
-- =============================================================================

drop policy if exists app_owners_select_own on public.app_owners;
drop policy if exists app_owners_select_admin on public.app_owners;

create policy app_owners_select
  on public.app_owners
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_app_owner())
    or (select private.has_permission('users.manage', (select private.current_university_id())))
  );
