-- Phase 15: delete a member's uploaded Storage files when their account is deleted.
--
-- Why: public.delete_my_account() deletes auth.users, and every database row cascades, but files in
-- Supabase Storage are not database rows of the user, so photos stayed behind (orphans).
-- Direct DELETE from storage.objects is refused by Supabase and would not remove the file bytes
-- anyway, so the files must go through the Storage API.
--
-- How (server-side, inside the existing deletion path):
--   1. A BEFORE DELETE trigger on auth.users records the paths of the files that belong to the
--      account (queued while the rows still exist, so referenced paths can be read).
--   2. The same trigger asks the "account-storage-cleanup" Edge Function (service role, Storage
--      API remove) to process the queue, via pg_net. If that call can't be made, nothing fails:
--      the queue keeps the rows.
--   3. A pg_cron job every 10 minutes retries anything still queued (e.g. Storage API down).
-- Only files of accounts deleted from now on are queued. Existing orphaned files are not touched.
--
-- One-time setup per project: deploy the Edge Function "account-storage-cleanup" and set
-- private.storage_cleanup_config.project_url to that project's URL. Until then, deletions still
-- succeed and files wait in the queue.

create table if not exists private.storage_deletion_queue (
  id            bigint generated always as identity primary key,
  user_id       uuid not null,
  bucket_id     text not null,
  object_name   text not null,
  queued_at     timestamptz not null default now(),
  attempts      integer not null default 0,
  last_attempt_at timestamptz,
  last_error    text,
  unique (bucket_id, object_name)
);
revoke all on table private.storage_deletion_queue from public, anon, authenticated;

create table if not exists private.storage_cleanup_config (
  id          boolean primary key default true check (id),
  project_url text check (project_url ~ '^https://[a-z0-9]+\.supabase\.co$'),
  token       text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
revoke all on table private.storage_cleanup_config from public, anon, authenticated;
insert into private.storage_cleanup_config (id) values (true) on conflict (id) do nothing;

-- Paths of the Storage files that belong to one account.
create or replace function private.account_storage_files(p_uid uuid)
returns table (bucket_id text, object_name text)
language sql
stable
security definer
set search_path = ''
as $$
  with owned_orgs as (
    select o.id from public.organizations o where o.owner_id = p_uid
  ),
  gone_events as (
    select e.id from public.events e
    where e.created_by = p_uid or e.organization_id in (select id from owned_orgs)
  ),
  gone_posts as (
    select p.id, p.image_path from public.posts p
    where p.author_id = p_uid or p.organization_id in (select id from owned_orgs)
  ),
  referenced as (
    select 'avatars'::text b, pr.avatar_path n from public.profiles pr
      where pr.id = p_uid and pr.avatar_path is not null
    union
    select 'post-images', gp.image_path from gone_posts gp where gp.image_path is not null
    union
    select 'yard-photos', ph from public.yard_listings l, unnest(l.photo_paths) ph
      where l.seller_id = p_uid
    union
    select 'event-images', e.image_path from public.events e
      where e.id in (select id from gone_events) and e.image_path is not null
    union
    select 'organization-logos', o.logo_path from public.organizations o
      where o.id in (select id from owned_orgs) and o.logo_path is not null
  )
  select distinct o.bucket_id, o.name
  from storage.objects o
  where
    -- Uploaded by this account (owner_id is text on hosted projects).
    (to_jsonb(o) ->> 'owner_id') = p_uid::text
    or o.owner = p_uid
    -- Personal folders: {university}/{user}/...
    or (o.bucket_id in ('avatars', 'post-images', 'yard-photos')
        and (storage.foldername(o.name))[2] = p_uid::text)
    -- Files the account's rows point to.
    or exists (select 1 from referenced r where r.b = o.bucket_id and r.n = o.name)
    -- Folders of events / organizations that disappear with the account: {university}/{id}/...
    or (o.bucket_id = 'event-images'
        and (storage.foldername(o.name))[2] in (select id::text from gone_events))
    or (o.bucket_id = 'organization-logos'
        and (storage.foldername(o.name))[2] in (select id::text from owned_orgs))
    -- Folder of a post that disappears with the account, if posts use {university}/{post}/...
    or (o.bucket_id = 'post-images'
        and (storage.foldername(o.name))[2] in (select id::text from gone_posts));
$$;
revoke all on function private.account_storage_files(uuid) from public, anon, authenticated;

create or replace function private.queue_account_storage_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.storage_deletion_queue (user_id, bucket_id, object_name)
  select old.id, f.bucket_id, f.object_name from private.account_storage_files(old.id) f
  on conflict (bucket_id, object_name) do nothing;

  -- Ask the cleanup function to run now. Never block or fail the deletion.
  begin
    perform private.request_storage_cleanup();
  exception when others then
    null;
  end;
  return old;
end;
$$;
revoke all on function private.queue_account_storage_cleanup() from public, anon, authenticated;

drop trigger if exists queue_account_storage_cleanup on auth.users;
create trigger queue_account_storage_cleanup
  before delete on auth.users
  for each row execute function private.queue_account_storage_cleanup();

-- Calls the Edge Function if pg_net is installed and the project URL is configured. The function is
-- deployed with verify_jwt = false and only accepts requests carrying the random token below, which
-- only the database (and the function, via the service role) can read. Returns the pg_net request id.
create or replace function private.request_storage_cleanup()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cfg private.storage_cleanup_config%rowtype;
  v_req bigint;
begin
  if not exists (select 1 from private.storage_deletion_queue) then
    return null;
  end if;
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    return null;
  end if;
  select * into v_cfg from private.storage_cleanup_config where id;
  if v_cfg.project_url is null then
    return null; -- not configured yet: rows stay queued
  end if;
  update private.storage_deletion_queue
     set attempts = attempts + 1, last_attempt_at = now();
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    into v_req
    using rtrim(v_cfg.project_url, '/') || '/functions/v1/account-storage-cleanup',
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-cleanup-token', v_cfg.token);
  return v_req;
end;
$$;
revoke all on function private.request_storage_cleanup() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('get-active-storage-cleanup', '*/10 * * * *',
                          'select private.request_storage_cleanup()');
  end if;
end;
$$;

-- Service-role-only API for the Edge Function (the private schema isn't exposed to the Data API).
create or replace function public.storage_cleanup_token()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select token from private.storage_cleanup_config where id;
$$;

create or replace function public.storage_cleanup_pending(p_limit integer default 500)
returns table (id bigint, bucket_id text, object_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, q.bucket_id, q.object_name from private.storage_deletion_queue q
  order by q.id limit least(greatest(coalesce(p_limit, 500), 1), 1000);
$$;

create or replace function public.storage_cleanup_done(p_ids bigint[])
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.storage_deletion_queue q where q.id = any (p_ids);
$$;

create or replace function public.storage_cleanup_failed(p_ids bigint[], p_error text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.storage_deletion_queue q set last_error = left(coalesce(p_error, ''), 200)
  where q.id = any (p_ids);
$$;

revoke all on function public.storage_cleanup_token() from public, anon, authenticated;
revoke all on function public.storage_cleanup_pending(integer) from public, anon, authenticated;
revoke all on function public.storage_cleanup_done(bigint[]) from public, anon, authenticated;
revoke all on function public.storage_cleanup_failed(bigint[], text) from public, anon, authenticated;
grant execute on function public.storage_cleanup_token() to service_role;
grant execute on function public.storage_cleanup_pending(integer) to service_role;
grant execute on function public.storage_cleanup_done(bigint[]) to service_role;
grant execute on function public.storage_cleanup_failed(bigint[], text) to service_role;
