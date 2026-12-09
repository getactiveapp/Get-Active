-- =============================================================================
-- 3600: Phase 9 — notification category for The Yard (offers, bids, meetups,
-- listing decisions). Its own migration because a new enum value can't be used
-- in the same transaction that adds it (3700 uses it).
-- =============================================================================

alter type public.notification_category add value if not exists 'yard';
