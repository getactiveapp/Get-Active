-- Phase 15 run 4: fix the automatic storage-cleanup call after account deletion.
--
-- Root cause: API requests (PostgREST, role "authenticator") preload the "safeupdate" library,
-- which rejects any UPDATE without a WHERE clause ("UPDATE requires a WHERE clause", SQLSTATE 21000).
-- private.request_storage_cleanup() ran "update private.storage_deletion_queue set attempts = ..."
-- with no WHERE, so when delete_my_account() was called through the API the request failed, and the
-- trigger's exception handler swallowed the error. The SQL editor and pg_cron don't load safeupdate,
-- so manual calls and the retry job were not affected.
-- Fix: add WHERE true.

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
  -- WHERE true: required because API sessions load safeupdate, which blocks UPDATE without WHERE.
  update private.storage_deletion_queue
     set attempts = attempts + 1, last_attempt_at = now()
   where true;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    into v_req
    using rtrim(v_cfg.project_url, '/') || '/functions/v1/account-storage-cleanup',
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-cleanup-token', v_cfg.token);
  return v_req;
end;
$$;
revoke all on function private.request_storage_cleanup() from public, anon, authenticated;

drop table if exists private.diag_cleanup_log;
