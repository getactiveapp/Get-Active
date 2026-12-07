-- =============================================================================
-- 2100: Phase 5 fix — check-in area triggers vs. cascades.
--
-- Found by scripts/e2e-dev-phase5.mjs teardown on DEV: deleting an account that
-- had edited a check-in area failed. The FK "updated_by ... on delete set null"
-- runs an UPDATE on event_geofences, and the BEFORE UPDATE trigger re-stamped it
-- (and raised "Event not found" when the account's events were being deleted in
-- the same cascade). That would also have blocked account deletion (§47).
--
--   * The stamping trigger now runs only when a host changes the area itself.
--   * The audit trigger records host edits, and skips removals caused by the
--     event itself being deleted (that is the event's own trail).
-- =============================================================================

drop trigger event_geofences_prepare on public.event_geofences;
create trigger event_geofences_prepare
  before insert or update of event_id, latitude, longitude, radius_m, opens_minutes_before
  on public.event_geofences
  for each row execute function private.prepare_event_geofence();

create or replace function private.audit_event_geofence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.events e where e.id = old.event_id) then
      perform private.write_audit(old.university_id, 'event.check_in_area_removed', 'event_geofences',
        old.event_id::text, '{}'::jsonb);
    end if;
    return old;
  end if;
  perform private.write_audit(new.university_id,
    case when tg_op = 'INSERT' then 'event.check_in_area_set' else 'event.check_in_area_changed' end,
    'event_geofences', new.event_id::text,
    jsonb_build_object('radius_m', new.radius_m, 'opens_minutes_before', new.opens_minutes_before));
  return new;
end;
$$;

drop trigger event_geofences_audit on public.event_geofences;
create trigger event_geofences_audit
  after insert or delete or update of latitude, longitude, radius_m, opens_minutes_before
  on public.event_geofences
  for each row execute function private.audit_event_geofence();
