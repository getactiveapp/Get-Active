-- =============================================================================
-- 2400: Phase 6 — notification category for organizations you follow
-- (spec §32 "Organization ... posts"). Its own migration because a new enum
-- value can't be used in the transaction that adds it.
-- =============================================================================
alter type public.notification_category add value if not exists 'organizations' after 'posts';
