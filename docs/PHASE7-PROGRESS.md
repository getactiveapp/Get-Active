# Phase 7 progress log (Social)

Branch `phase-7-social` (from `phase-6-organizations` 6efec93). PR into `phase-6-organizations`.
DEV only (vewkyqyamwawyxflxiln). Never PROD (lqtbkuqvoiiljmnoixei).

## Plan

1. Migrations `2900` (notification category `friend_finder`) and `3000` social (Next Door topic,
   like/share counters, review state on posts; likes, hides, blocks, Friend Finder settings and
   mutual connections, shares, reports + moderation RPCs, `campus_feed`, posts in `search_campus`).
2. DB tests `supabase/tests/social_test.sql` (+ run-local.sh).
3. App: Social tab (Feed with For you / Latest / School / Organizations, Next Door, Friend Finder),
   post card actions (like, share, hide, report, block), post detail, share-to-connection screen,
   report screen, Friend Finder settings + requests, blocked members, admin report queue,
   Next Door option in the post form, search posts, notification routes/category.
4. Jest tests, DEV e2e `scripts/e2e-dev-phase7.mjs`, screenshots, docs/SOCIAL.md, PR, CI, DEV cleanup.

## Done

- Migrations 2900, 3000 written; all DB suites pass locally (social_test.sql 93 assertions).
- Applied to DEV (versions recorded as 20261207002900 / 20261207003000); report policies merged
  into one (advisor). Types regenerated (organization_contacts.university_id kept optional in
  Insert like Phase 6, the trigger sets it).
- App: Social tab (Feed scopes, Next Door, Friend Finder panel), PostCard like/share/hide/report/
  block, post detail, share-with-connections, report, Friend Finder requests + privacy, blocked
  members, Review reports (admin), Next Door option in New post, Home "Campus activity" shows the
  top of the feed, search shows posts, notification category + routes, Profile entries.
- Jest 210/210 (26 suites), typecheck, lint, format clean.

## Next

- DEV e2e `scripts/e2e-dev-phase7.mjs`, screenshots, docs/SOCIAL.md, PR, CI, DEV cleanup.

## Open decisions (defaults picked)

- No comments/replies (spec §26 lists view, like, share, report, block; students can't post).
- Friend Finder: opt-in + mutual; connections are private and only enable in-app sharing.
- Students/Active Members match with each other; Faculty/Staff with each other.
- 3 open reports from different members put a post under review (hidden) until a moderator decides.
