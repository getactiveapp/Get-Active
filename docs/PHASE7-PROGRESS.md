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

## Final changes from Jalen (t35u, 2026-12-08 evening)

Jalen's message t35u: Next Door viewing filter, Alumni on Next Door but not Friend Finder,
Faculty/Staff not on Friend Finder, 50 likes/day and no DMs stay. He approved Phase 7 once these
were in.

- Migration `20261207003400_next_door_filter_and_audiences.sql` (commit d864baf) and the app,
  Jest, e2e and docs changes (commit b25038d). The viewer picks All schools (default) or 10, 25, 50
  or 100 miles. Shared events can reach every campus ("Share with other campuses", off by default),
  and the filter decides what shows. Friend Finder is for Students and Active Members only, in the
  UI and enforced in the database. Alumni and Active Alum can use Next Door.
- Checks on `b25038d` (resumed after an interruption): CI green (both jobs). Jest 252/252 (30
  suites, includes the theming tests). DB suites all pass locally (684 checks). DEV e2e
  `scripts/e2e-dev-phase7.mjs` 60/62: the 2 misses are assertions that assume DEV holds no other
  schools or listings ("a radius of 10 miles shows exactly one school" and "Wilberforce event count
  is 1"). They failed only because the theming worker's demo schools and listings were on DEV at the
  time. All the real filter, audience and Friend Finder checks passed.
- The stored SQL of 2900 and 3100–3400 on DEV matches the repo files byte for byte. 3000 on DEV was
  applied from an earlier draft of the file (it had two SELECT policies on `content_reports` where
  the repo has one combined policy). DEV and PROD now have identical policy, function and column
  fingerprints.

### PROD (lqtbkuqvoiiljmnoixei), applied 2026-12-08 ~6:03 PM ET

Applied in order with the Supabase MCP `apply_migration`, SQL identical to the repo files
(md5 verified against the stored statements), authorized by Jalen's t35u approval. The migration
history table was not edited by hand. The MCP records the run time as the version, so PROD
versions differ from the repo file names (same as Phases 5 and 6):

| Repo file                                      | PROD version   |
| ---------------------------------------------- | -------------- |
| 20261207002900_social_notification_category    | 20261208230259 |
| 20261207003000_social                          | 20261208230303 |
| 20261207003100_social_account_deletion_reports | 20261208230306 |
| 20261207003200_next_door_nearby_universities   | 20261208230310 |
| 20261207003300_friend_finder_discover          | 20261208230313 |
| 20261207003400_next_door_filter_and_audiences  | 20261208230317 |

(The 23:02–23:03 values are UTC; that is 6:02–6:03 PM ET.)

Verified on PROD: 38 public tables, all with RLS on; 97 policies; 40 public and 99 private
functions; both cron jobs (get-active-check-in-open, get-active-event-reminders, every minute)
untouched, and Phase 7 adds no cron job. Reference data: 1 university, 37 interests, 30
permissions, 124 role permissions, 3 email rules, plus 1 nearby-university row (Wilberforce, seeded
by 3200). 0 users and 0 posts. Security advisors: 33 warnings, all the same kind
(`authenticated_security_definer_function_executable`: signed-in RPCs that check permissions inside
the function). No new kind of warning.

### Screenshots and DEV state (2026-12-08, evening)

- Final screenshots (release APK on DEV, Android emulator) in
  `/workspace/screenshots-getactive/phase7/v3/`: `01-next-door-all-schools.png`,
  `02-next-door-10-miles.png`, `03-next-door-alumni.png` (Feed and Next Door only, no Friend
  Finder), `04-faculty-social-no-friend-finder.png`.
- The e2e test users and the alumni screenshot account were removed from DEV. The theming worker's
  demo accounts, posts, events, extra nearby schools and listings were still on DEV when this was
  written (not mine to delete while that work is running); they must be removed before DEV is
  called clean again.

## Light and dark mode (2026-12-08)

Requested by Jalen (t34u). Details in `docs/THEMING.md`.

- Commit ceb957b: token themes (`lightColors` / `darkColors`), `ThemeProvider` + `useTheme()`,
  System / Light / Dark preference saved on the device (no DB change), Appearance setting in Profile,
  themed tab bar, status bar, splash, Next Door and Friend Finder. 7347789 adds `docs/THEMING.md`.
- Dark is the original look. Light is white / light gray, black text, red accents (WCAG AA checked
  in `src/theme/__tests__/colors.test.ts`). Photo overlays and the G + A logo are unchanged.
- Verified at 7347789: typecheck, lint, prettier clean; Jest 252/252 (30 suites).
- Screenshots (release APK of b25038d on a separate Android emulator, DEV): Home, Social feed,
  Next Door (with the All schools / miles filter), Friend Finder, event detail, Profile → Appearance,
  each in light and dark, plus welcome, sign in, Events and The Yard in light. Saved in
  `/workspace/screenshots-getactive/theme/`.
- Demo data removed from DEV afterwards (demo users, events, posts, listings, the four extra nearby
  universities, avatars and event images through the Storage API). Kept reference data.
