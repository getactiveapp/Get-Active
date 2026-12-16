-- Phase 15: account deletion queues the account's Storage files for server-side removal.
-- One transaction, rolled back.
begin;

create schema test_helpers;
create function test_helpers.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end $$;
create function test_helpers.reset_actor() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function test_helpers.expect(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then
    raise exception 'FAILED: %', p_label;
  end if;
  raise notice 'ok: %', p_label;
end $$;
create function test_helpers.sign_up(p_id uuid, p_email text, p_meta jsonb)
returns void language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (p_id, p_email, now(),
          p_meta || jsonb_build_object('university_id', (select id::text from public.universities where slug = 'central-state')));
end $$;

select test_helpers.sign_up('a1500000-0000-0000-0000-000000000001', 'del15a.csu@centralstate.edu', '{"account_type":"student","display_name":"Del A"}');
select test_helpers.sign_up('a1500000-0000-0000-0000-000000000002', 'keep15b.csu@centralstate.edu', '{"account_type":"student","display_name":"Keep B"}');

create temp table ids as select id as csu from public.universities where slug = 'central-state';
grant select on ids to authenticated;
grant usage on schema test_helpers to anon, authenticated;

-- Files: A's avatar, A's yard photo (in A's folder), B's avatar, and an orphan with no owner.
insert into storage.objects (bucket_id, name, owner) values
  ('avatars', (select csu from ids) || '/a1500000-0000-0000-0000-000000000001/me.jpg', 'a1500000-0000-0000-0000-000000000001'),
  ('yard-photos', (select csu from ids) || '/a1500000-0000-0000-0000-000000000001/lamp.jpg', 'a1500000-0000-0000-0000-000000000001'),
  ('post-images', (select csu from ids) || '/a1500000-0000-0000-0000-000000000001/post.jpg', null),
  ('avatars', (select csu from ids) || '/a1500000-0000-0000-0000-000000000002/me.jpg', 'a1500000-0000-0000-0000-000000000002'),
  ('yard-photos', (select csu from ids) || '/d62a5014-0000-0000-0000-000000000000/orphan.jpg', null);

select test_helpers.expect((select count(*) from private.storage_deletion_queue) = 0,
  'nothing is queued before a deletion');

select test_helpers.act_as('a1500000-0000-0000-0000-000000000001');
select public.delete_my_account();
select test_helpers.reset_actor();

select test_helpers.expect(
  not exists (select 1 from auth.users where id = 'a1500000-0000-0000-0000-000000000001'),
  'delete_my_account still deletes the account');
select test_helpers.expect(
  (select array_agg(bucket_id || ':' || split_part(object_name, '/', 3) order by bucket_id, object_name)
     from private.storage_deletion_queue where user_id = 'a1500000-0000-0000-0000-000000000001')
  = array['avatars:me.jpg', 'post-images:post.jpg', 'yard-photos:lamp.jpg'],
  'the deleted account''s avatar, post image and Yard photo are queued');
select test_helpers.expect(
  not exists (select 1 from private.storage_deletion_queue
              where object_name like '%a1500000-0000-0000-0000-000000000002%' or object_name like '%orphan.jpg'),
  'other members'' files and existing orphans are not queued');
select test_helpers.expect(
  (select count(*) from storage.objects) >= 5,
  'queueing does not delete Storage rows directly (the Storage API removes the files)');

-- Clients can't read or change the queue or its token.
select test_helpers.expect(
  not has_table_privilege('authenticated', 'private.storage_deletion_queue', 'select')
  and not has_table_privilege('anon', 'private.storage_deletion_queue', 'select')
  and not has_table_privilege('authenticated', 'private.storage_cleanup_config', 'select')
  and not has_function_privilege('authenticated', 'private.request_storage_cleanup()', 'execute'),
  'queue, config and cleanup request are private');

-- Without a configured project URL the cleanup request is a no-op (rows stay queued).
select test_helpers.expect(private.request_storage_cleanup() is null,
  'cleanup request does nothing until the project URL is configured');

-- Deleting the other member queues only their files.
select test_helpers.act_as('a1500000-0000-0000-0000-000000000002');
select public.delete_my_account();
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) from private.storage_deletion_queue where user_id = 'a1500000-0000-0000-0000-000000000002') = 1,
  'second deletion queues that member''s avatar only');

select test_helpers.expect(
  not has_function_privilege('authenticated', 'public.storage_cleanup_token()', 'execute')
  and not has_function_privilege('anon', 'public.storage_cleanup_token()', 'execute')
  and not has_function_privilege('authenticated', 'public.storage_cleanup_pending(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.storage_cleanup_done(bigint[])', 'execute')
  and not has_function_privilege('authenticated', 'public.storage_cleanup_failed(bigint[], text)', 'execute')
  and has_function_privilege('service_role', 'public.storage_cleanup_token()', 'execute'),
  'only the service role can read the token and the queue');
select test_helpers.expect((select count(*) from public.storage_cleanup_pending(500)) = 4,
  'the cleanup function sees the queued files');
select public.storage_cleanup_done(array(select id from public.storage_cleanup_pending(500) where bucket_id = 'avatars'));
select test_helpers.expect((select count(*) from public.storage_cleanup_pending(500)) = 2,
  'finished files leave the queue');

rollback;
