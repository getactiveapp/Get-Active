-- =============================================================================
-- 2000: Phase 5 follow-up — advisor fixes for event_attendance (no rule change).
-- One SELECT policy instead of three, with auth.uid() evaluated once per query
-- (Supabase advisors: auth_rls_initplan, multiple_permissive_policies).
-- Same rules: your own (attendance.view_own), hosts for their events
-- (attendance.view_own_events), or university-wide (attendance.view_university).
-- =============================================================================

drop policy "Members see their own attendance" on public.event_attendance;
drop policy "Hosts see attendance for their events" on public.event_attendance;
drop policy "Authorized staff see university attendance" on public.event_attendance;

create policy "Attendance is visible to the member, the host and authorized staff"
  on public.event_attendance for select to authenticated
  using (
    (user_id = (select auth.uid()) and private.has_permission('attendance.view_own', university_id))
    or (private.has_permission('attendance.view_own_events', university_id)
        and exists (select 1 from public.events e
                    where e.id = event_id and e.created_by = (select auth.uid())))
    or private.has_permission('attendance.view_university', university_id)
  );
