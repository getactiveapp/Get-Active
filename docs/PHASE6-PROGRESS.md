# Phase 6 progress log (Organizations / Active Members)

Branch `phase-6-organizations` (from `phase-5-attendance` 21974da). PR into `phase-5-attendance`.
DEV only (vewkyqyamwawyxflxiln). Never PROD.

## Plan

1. Migrations 2400 (notification category), 2500 organizations (+officers, followers, logos,
   org events, approval → org, campus search), 2600 posts (+images, follower notices),
   2700 analytics (org + own events, aggregates only).
2. DB tests `supabase/tests/organizations_test.sql` (+ run-local.sh).
3. App: features/organizations, features/posts, features/analytics; screens
   organizations/index, organizations/new, organizations/[id] (+edit, officers, analytics),
   posts/new, posts/[id]/edit, analytics (own events); event form "Hosted by"; organizer link;
   member page posts; search; Profile entries; notification routes.
4. Jest tests, DEV e2e `scripts/e2e-dev-phase6.mjs`, screenshots, docs/ORGANIZATIONS.md, PR.

## Done

- (nothing yet)

## Next

- Migrations

## Open decisions (defaults picked)

- See docs/ORGANIZATIONS.md "Open questions".
