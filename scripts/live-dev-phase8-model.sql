-- Setup / teardown for scripts/live-dev-phase8-model.mjs on DEV ONLY. Demo rows use ids de900000-….
-- == setup == scripts/live-dev-phase8-model-seed.sql
-- == teardown ==
delete from public.external_events where title like 'DEMO %';
delete from public.events where id::text like 'de900000-%';
delete from public.organizations where id::text like 'de900000-%';
delete from public.audit_log
  where actor_id::text like 'de900000-%' or target_id like 'de900000-%'
     or metadata ->> 'user_id' like 'de900000-%' or metadata ->> 'created_by' like 'de900000-%';
delete from auth.users where id::text like 'de900000-%';
