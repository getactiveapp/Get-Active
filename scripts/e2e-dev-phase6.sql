-- Extra setup for scripts/e2e-dev-phase6.mjs on DEV ONLY. Run the setup block of
-- scripts/e2e-dev-phase4.sql first (it creates the confirmed e2e users), then this.

-- == setup ==
-- Usernames so the owner can add officers by @username.
update public.profiles set username = 'e2e_mo' where id = 'e2e00000-0000-4000-8000-0000000000a0';
update public.profiles set username = 'e2e_ben' where id = 'e2e00000-0000-4000-8000-00000000000b';
update public.profiles set username = 'e2e_ana' where id = 'e2e00000-0000-4000-8000-00000000000a';
-- Usernames for Faculty / alumni officer checks (2800).
update public.profiles set username = 'e2e_fay' where id = 'e2e00000-0000-4000-8000-00000000000f';
update public.profiles set username = 'e2e_al' where id = 'e2e00000-0000-4000-8000-0000000000a1';
-- Since Phase 12 officers need a paid Active Member membership. Ben's is created up front so it is
-- in place when the script's application is approved (Mo's comes from the Phase 4 setup).
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_e2e_ben' from public.profiles
where id = 'e2e00000-0000-4000-8000-00000000000b';

-- == teardown == (the script removes uploaded logos and post photos through the Storage API first)
-- delete from public.audit_log
--   where actor_id::text like 'e2e00000-%' or target_id like 'e2e00000-%'
--      or metadata ->> 'user_id' like 'e2e00000-%' or metadata ->> 'created_by' like 'e2e00000-%'
--      or metadata ->> 'owner_id' like 'e2e00000-%';
-- delete from auth.users where id::text like 'e2e00000-%';  -- cascades to profiles,
--   organizations (and their officers, posts), events, registrations, notifications
