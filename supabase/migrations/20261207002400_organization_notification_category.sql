-- =============================================================================
-- 2400: Phase 6 — notification category 'organizations'.
-- It was added for follower notifications. Jalen removed following from Phase 6
-- (2026-12-08), so nothing sends this category any more and the app no longer
-- lists it in notification settings. Postgres can't drop an enum value, and
-- DEV already has it, so it stays as an unused value.
-- Its own migration because a new enum value can't be used in the transaction
-- that adds it.
-- =============================================================================
alter type public.notification_category add value if not exists 'organizations' after 'posts';
