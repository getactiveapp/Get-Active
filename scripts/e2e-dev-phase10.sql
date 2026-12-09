-- Setup / teardown for scripts/e2e-dev-phase10.mjs on DEV ONLY (Supabase MCP or SQL editor).
-- Users are the e2e00000-* accounts from phases 4-9; E2E Dean (staff) is the University Admin.
--
-- == setup ==
-- 1. Run the setup block of scripts/e2e-dev-phase4.sql (confirmed, verified e2e users).
-- 2. Then this block: one past event hosted by E2E Fay with a removed check-in for E2E Ana, so the
--    script can test restoring it (check-ins are otherwise only written by public.check_in).
do $$
declare csu uuid; ev uuid := 'e2e00000-0000-4000-8000-0000000e0e01';
begin
  select id into csu from public.universities where slug = 'central-state';
  insert into public.events (id, university_id, created_by, host_name, title, description, category,
    starts_at, ends_at, location_name, location_address, status, host_kind, published_at)
  values (ev, csu, 'e2e00000-0000-4000-8000-00000000000f', 'E2E Fay', 'E2E Admin Check-in Event',
    'Phase 10 e2e', 'academics', now() - interval '3 hours', now() - interval '1 hour',
    'Wesley Hall', '1400 Brush Row Rd, Wilberforce, OH', 'published', 'university', now() - interval '2 days');
  insert into public.event_attendance (event_id, user_id, university_id, checked_in_at, status,
    distance_m, accuracy_m, radius_m, revoked_at, revoked_by, revoke_reason)
  values (ev, 'e2e00000-0000-4000-8000-00000000000a', csu, now() - interval '2 hours', 'revoked',
    12, 8, 100, now() - interval '90 minutes', 'e2e00000-0000-4000-8000-0000000000ad',
    'E2E removed by mistake');
end $$;
--
-- == teardown == (the script restores the campus settings it changes and deletes its email rule)
-- delete from public.audit_log
--   where actor_id::text like 'e2e00000-%' or target_id like 'e2e00000-%'
--      or metadata ->> 'user_id' like 'e2e00000-%' or metadata ->> 'created_by' like 'e2e00000-%';
-- delete from public.user_permission_grants  -- first: the grant trigger rejects the cascade's
--   where user_id::text like 'e2e00000-%' or granted_by::text like 'e2e00000-%';  -- granted_by update
-- delete from auth.users where id::text like 'e2e00000-%';  -- cascades to profiles, admins,
--   grants, events, attendance, notifications and activity days.
-- select count(*) from public.audit_log;  -- only rows from other work should remain
