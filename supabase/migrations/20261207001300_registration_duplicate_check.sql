-- =============================================================================
-- 1300: Phase 4 fix — a repeat RSVP reports "already going" (unique violation)
--       even when the event is full, so a double tap isn't shown as "full".
--       Found by scripts/e2e-dev-phase4.mjs on DEV.
-- =============================================================================

-- SECURITY INVOKER so the privileged-role bypass sees the real caller.
create or replace function private.validate_registration()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_event public.events;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  v_event := private.lock_event_for_registration(new.event_id);
  if v_event.id is null then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  if v_event.status <> 'published' then
    raise exception 'This event isn''t open for registration' using errcode = '23514';
  end if;
  if v_event.ends_at <= now() then
    raise exception 'This event has ended' using errcode = '23514';
  end if;
  -- A repeat RSVP is a duplicate, not "full" (lets clients treat it as done).
  if exists (select 1 from public.event_registrations er
             where er.event_id = new.event_id and er.user_id = new.user_id) then
    raise exception 'You’re already going to this event' using errcode = '23505';
  end if;
  if v_event.capacity is not null and v_event.going_count >= v_event.capacity then
    raise exception 'This event is full' using errcode = '23514';
  end if;
  if new.user_id is distinct from auth.uid() then
    raise exception 'You can only register yourself' using errcode = '42501';
  end if;
  new.university_id := v_event.university_id;
  new.created_at := now();
  new.reminder_sent_at := null;
  new.start_notified_at := null;
  return new;
end;
$$;
