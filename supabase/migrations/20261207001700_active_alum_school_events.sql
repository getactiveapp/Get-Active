-- =============================================================================
-- 1700: Phase 4 follow-up (Jalen, Dec 7 2026): "Active alum events will count as
--       a school event so regular alumni accounts can see those as well."
--
-- Events created by Active Alum accounts are now school events (host_kind =
-- 'university'), like those by University Admins, Faculty and Staff, so Alumni
-- and Active Alum accounts see them everywhere the 1400 rule applies (events
-- RLS, search, Home, recommendations, campus search, RSVP, images, notices and
-- reminders). Events by Active Members stay member events, hidden from alumni.
-- private.guard_event_write() calls this function at creation, so only the
-- function and a backfill change.
-- =============================================================================

create or replace function private.is_school_host(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.user_roles(p_user_id, p_university_id) r(role)
    where r.role in ('faculty', 'staff', 'active_alum', 'university_admin')
  );
$$;

comment on column public.events.host_kind is
  'university = created by a University Admin, Faculty, Staff or Active Alum (visible to alumni); member = everyone else, e.g. Active Members (hidden from alumni). Set by the database at creation.';

-- Backfill existing Active Alum events (runs as the migration owner, which the
-- write guard lets through).
update public.events e
   set host_kind = 'university'
 where e.host_kind = 'member'
   and exists (select 1 from public.profiles p
               where p.id = e.created_by and p.account_type = 'active_alum');
