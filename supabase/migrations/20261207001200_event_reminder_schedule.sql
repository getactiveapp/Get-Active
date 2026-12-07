-- =============================================================================
-- 1200: Phase 4 — schedule event reminders every 5 minutes with pg_cron.
--
-- pg_cron is a Supabase-provided extension (no outside service). Plain local
-- PostgreSQL used by `npm run test:db` doesn't ship it, so the schedule is only
-- created where the extension is available; the tests call
-- private.send_event_reminders() directly instead.
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'get-active-event-reminders';
    perform cron.schedule('get-active-event-reminders', '*/5 * * * *',
                          'select private.send_event_reminders()');
  else
    raise notice 'pg_cron not available here; event reminders are not scheduled';
  end if;
end;
$$;
