-- =============================================================================
-- 2900: Phase 7 — notification category for Friend Finder (connection requests
-- and acceptances). Its own migration because a new enum value can't be used
-- in the same transaction that adds it (3000 uses it).
-- =============================================================================

alter type public.notification_category add value if not exists 'friend_finder';
