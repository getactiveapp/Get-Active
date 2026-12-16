-- Setup / teardown for scripts/e2e-dev-phase13.mjs on DEV ONLY (Supabase MCP or SQL editor).
-- Users are the e2e00000-* accounts; E2E Dean (staff) is the University Admin.
--
-- == setup ==
-- 1. Run the setup block of scripts/e2e-dev-phase4.sql (confirmed, verified e2e users).
-- 2. Then this block: Mo is a paid Active Member (since 5400 the creator tools need it).
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_e2e_phase13_mo' from public.profiles
where id = 'e2e00000-0000-4000-8000-0000000000a0';
--
-- == teardown ==
-- delete from public.content_reports where reporter_id::text like 'e2e00000-%';
-- delete from public.audit_log
--   where actor_id::text like 'e2e00000-%' or target_id like 'e2e00000-%'
--      or metadata ->> 'user_id' like 'e2e00000-%' or metadata ->> 'created_by' like 'e2e00000-%'
--      or target_id in (select id::text from public.events where title like 'E2E P13 %');
-- delete from auth.users where id::text like 'e2e00000-%';  -- cascades to profiles, events,
--   reports, suspensions, HYPE MAN chats and request log, blocks, memberships, notifications.
-- select count(*) from public.member_suspensions;  -- 0
-- select count(*) from public.content_reports;   -- what DEV had before the run
