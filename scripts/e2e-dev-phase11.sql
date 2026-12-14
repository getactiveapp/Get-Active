-- Setup / teardown for scripts/e2e-dev-phase11.mjs on DEV ONLY (Supabase MCP or SQL editor).
-- Users are the e2e00000-* accounts from phases 4-10; E2E Dean (staff) is the University Admin.
--
-- == setup ==
-- 1. Run the setup block of scripts/e2e-dev-phase4.sql (confirmed, verified e2e users).
-- 2. Then this block. Phase 4 made E2E Ari an Active Alum directly; since Phase 11 the account
--    type follows the membership, so Ari starts as a regular Alumni account and the script has
--    E2E Dean grant the membership.
update public.profiles set account_type = 'alumni'
where id = 'e2e00000-0000-4000-8000-0000000000a2';
--
-- == teardown ==
-- delete from public.audit_log
--   where actor_id::text like 'e2e00000-%' or target_id like 'e2e00000-%'
--      or metadata ->> 'user_id' like 'e2e00000-%' or metadata ->> 'created_by' like 'e2e00000-%';
-- delete from auth.users where id::text like 'e2e00000-%';  -- cascades to profiles, admins,
--   alumni profiles, memberships, events, registrations, notifications and activity days.
-- select count(*) from public.alumni_memberships;  -- 0
