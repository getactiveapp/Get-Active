-- =============================================================================
-- 6400: Owner role — add 'owner' to public.app_role enum.
--
-- Kept in its own migration because PostgreSQL cannot use a newly added enum
-- value within the same transaction that added it.
-- =============================================================================

alter type public.app_role add value if not exists 'owner';
