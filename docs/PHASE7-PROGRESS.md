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

## Finish pass (2026-12-08, afternoon)

- DEV e2e `scripts/e2e-dev-phase7.mjs`: **39/39 passed** (after clearing leftover demo data).
- Found and fixed a real bug: **deleting an account whose posts had open reports failed**
  (`delete_my_account` included). New migration `3100`
  (`20261207003100_social_account_deletion_reports.sql`), applied to DEV only (recorded as
  20261207003100). DB test added in `social_test.sql`; all DB suites pass locally.
- Typecheck, lint, format clean; Jest 211/211 (26 suites).
- `docs/SOCIAL.md` written.
- Screenshots in `/workspace/screenshots-getactive/phase7/` (01 feed, 02 Next Door,
  03 Friend Finder matches, 04 post with like/share, 05 report, 06 admin report queue,
  07 Home campus activity, 08 Friend Finder privacy, 09 post menu).
- New open question: reports about a deleted member are deleted with the account (default).
- PR: https://github.com/getactiveapp/Get-Active/pull/8 ("Phase 7: Social" → phase-6-organizations). CI green (both jobs).
- DEV cleaned: 0 users, posts, events, organizations, reports, storage objects; reference data
  kept (1 university, 37 interests). Storage images removed through the Storage API.
- Waiting for Jalen's Phase 7 approval. 2900, 3000, 3100 are DEV only.

## Redesign: Next Door = nearby universities, Friend Finder = Discover (2026-12-08)

From Jalen's prototype video (t33u).

- Commits a84904d (migrations `3200` Next Door nearby universities, `3300` Friend Finder
  Discover, DB tests), 30b8d2c (app screens, old Next Door post UI removed, Jest), 0835545 (DEV
  e2e updated, 55/55).
- `3200` and `3300` are on DEV only. The stored SQL on DEV matches the repo files byte for byte
  (md5 dd447801… / beac526d…). Nothing on PROD.

## Finish pass for the redesign (2026-12-08, late afternoon)

- Uncommitted `card.tsx` change kept: `lineHeight: 62` on the initials fallback so the letters
  aren't clipped. Small visual change; the release APK on the emulator (built 16:18 ET, after the
  edit at 16:17 ET) already shows it cleanly.
- Typecheck, lint, format clean. Jest 224/224 (27 suites). DB suites all pass locally (661
  checks; social 102, next_door 34).
- DEV e2e `scripts/e2e-dev-phase7.mjs`: first run 54/55. The one failure ("the event count comes
  from the database") was leftover screenshot demo listings on Wilberforce, not a code bug.
- Friend Finder empty-state screenshot: `/workspace/screenshots-getactive/phase7/v2/07-friend-finder-empty.png`.
- `docs/SOCIAL.md` and the PR #8 description updated for the redesign.
- Rerun on clean DEV: **55/55**. DEV cleaned afterwards: 0 users, posts, events, organizations,
  reports, swipes, connections, invites, external listings, storage objects. Kept: 1 university,
  37 interests, permissions, role permissions, email rules, organization limits, Wilberforce
  nearby-university row.
