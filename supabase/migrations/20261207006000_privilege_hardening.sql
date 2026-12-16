-- =============================================================================
-- 6000: Phase 14 — table privilege hardening (spec §44, §47 "RBAC and database security").
--
-- The Phase 1 rule is that signed-out (anon) clients get nothing except the university picker and
-- the sign-up email rules. A review of grants on DEV found five tables created later that still had
-- Supabase's default ALL grant for anon (interests, notification_preferences, notifications,
-- profile_interests, university_email_rules). Row level security already stopped anon reading or
-- writing rows, so nothing leaked, but the grants should not be there.
--
-- Also:
--   * Signed-in members never need TRUNCATE, TRIGGER or REFERENCES on app tables (PostgREST cannot
--     use them, and TRUNCATE ignores row level security), so those are removed.
--   * Default privileges no longer hand anon access to tables, functions and sequences created by
--     future migrations; each migration grants what it needs explicitly (as every phase already does).
-- Nothing a member can do in the app changes.
-- =============================================================================

revoke all on all tables in schema public from anon;
grant select on public.universities, public.university_email_rules to anon;
do $$
begin
  -- Older table, still read by the sign-up screen in earlier builds.
  if to_regclass('public.university_email_domains') is not null then
    execute 'grant select on public.university_email_domains to anon';
  end if;
end $$;

revoke truncate, trigger, references on all tables in schema public from anon, authenticated;

alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;
