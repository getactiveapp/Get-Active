-- Local test harness only (not a migration): posts written by older test files stand for posts
-- that already passed the Phase 15 pre-publish safety check. tests/phase15_post_moderation_test.sql
-- drops this trigger and exercises the real screening flow.
create schema test_helpers_legacy;
create function test_helpers_legacy.publish_posts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.posts set moderation_status = 'published' where moderation_status = 'screening';
  return null;
end $$;
create trigger test_legacy_publish_posts after insert on public.posts
  for each statement execute function test_helpers_legacy.publish_posts();
