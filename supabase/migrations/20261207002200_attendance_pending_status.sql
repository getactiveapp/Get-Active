-- =============================================================================
-- 2200: Phase 5 decisions (Jalen, Dec 7) — step 1 of 2.
-- A new enum value can't be used in the transaction that adds it, so the value
-- lives alone here and migration 2300 builds on it.
--   pending = a manual check-in request waiting for a University Admin.
-- =============================================================================
alter type public.attendance_status add value if not exists 'pending';
