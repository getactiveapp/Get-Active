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

- Migrations 2400-2700 applied on DEV (versions match file names); types regenerated.
- DB tests: organizations_test.sql 92 assertions; all suites pass locally.
- App: organizations directory/profile/new/edit/officers/analytics, own-event analytics,
  posts new/edit, Hosted by on new events, organizer link, Search, Profile, Events tab,
  member page, notification category + route.
- Jest 192 tests pass; typecheck, lint, format clean.
- DEV e2e `scripts/e2e-dev-phase6.mjs`: 70/70; DEV torn down to 0 test data afterwards.
- docs/ORGANIZATIONS.md, ARCHITECTURE.md, EVENTS.md updated.

## Next

- Screenshots (release APK on the emulator, demo data), PR, CI, final DEV cleanup.

## Open decisions (defaults picked)

- See docs/ORGANIZATIONS.md "Defaults chosen" and "Open questions".

## Finish-up (2026-12-08, 10:05 AM ET)

- PR #7 https://github.com/getactiveapp/Get-Active/pull/7 (phase-6-organizations → phase-5-attendance),
  retitled "Phase 6: Organizations". CI: both jobs green.
- Re-ran locally: Jest 192/192 (24 suites; run without the DEV `.env` exported, which makes the two
  "no backend" navigation tests fail), typecheck, lint, format clean; all DB suites pass locally
  (organizations_test.sql 92 assertions).
- Screenshots (release APK on the emulator, demo data on DEV), in
  /workspace/screenshots-getactive/phase6/: 01 organizations directory, 02 organization profile with
  posts, 03 create organization, 04 new post, 05 organization analytics, 06 "Hosted by" event form,
  07 Events tab with the Organizations button.
- DEV cleaned: 0 users, profiles, organizations, posts, events, followers, notifications, audit rows,
  storage objects. Reference data kept (1 university, 3 email rules, 37 interests, 30 permissions,
  124 role permissions). PROD not touched.
- Status: waiting for Jalen's review of Phase 6.

## Jalen's feedback (2026-12-08, ~11:40 AM ET)

- **Following removed** ([pt28u]): no Follow button, follower counts, "Following" filter,
  `organization_followers` table/policies/triggers, follower notifications, or follower analytics.
  Edited Phase 6 migrations 2500–2700 directly (Phase 6 not on PROD). DEV: reset only Phase 6
  objects (restored `guard_event_write` / `search_campus` from 1400), re-applied 2400–2700,
  re-recorded versions 2400–2700 in `supabase_migrations.schema_migrations`. PROD untouched.
  The unused `organizations` notification enum value stays (can't be dropped) and is hidden in settings.
- **Home**: Featured carousel = all admin-featured events + upcoming organization-hosted events
  (org name on the card; "Featured" badge only on admin-featured). Alumni rule via events RLS.
- **HYPE MAN tips** in analytics: rule-based in Postgres (`private.hype_man_analytics_tips`),
  returned as `hype_man_tips` by the analytics RPCs after their permission checks. No AI service
  exists yet (HYPE MAN is Phase 8).
- Tests: Jest 194/194; DB suites pass locally (organizations_test.sql 92 assertions, incl. tips);
  DEV e2e 64/64.
- Screenshots retaken: 01 directory, 02 profile posts, 04 new post, 05 analytics (HYPE MAN tips),
  06 Hosted by; new 08 Home with an organization event.

## Jalen's answers to the remaining Phase 6 questions (2026-12-08, ~12:00 PM ET) [pt30u]

New additive migration `20261207002800_organization_contact_review_limits_officers.sql`
(applied to DEV only; `2400`–`2700` unchanged; PROD untouched).

1. **Contact approval**: contact details moved to `organization_contacts` (own RLS). New or
   edited details are pending; only managers and admins see them until a University Admin
   approves (`review_organization_contact`, rejection needs a reason; queue
   `list_pending_organization_contacts` / "Review organization contacts" screen). Edits to
   approved details go back to pending. Audited; the owner is notified of the decision.
2. **Officers moderate the organization's events**: officers can edit or cancel any event
   hosted by their organization and see its going list and attendance (events, registrations,
   geofences, attendance and storage policies).
3. **Limits**: 1 organization per Active Member, up to 5 officers besides the owner.
   `university_organization_limits` (per university) and `organization_limit_overrides`
   (per person, for a future paid tier; no subscription built). School organizations exempt.
4. **Advisors**: Faculty and Staff can be officers (labelled "Advisor"), like Active Members.
   Students without Active Member status and Alumni can't.

- Tests: Jest 197/197 (24 suites); typecheck, lint, format clean; all DB suites pass locally
  (organizations_test.sql 117 assertions); DEV e2e 81/81.
- Screenshots: new 09 organization profile with contact "Pending approval" (owner view),
  10 Officers screen with a Faculty officer labelled "Advisor" and "Up to 5 officers besides
  the owner".
- DEV cleaned: 0 users, profiles, organizations, contacts, posts, events, notifications,
  audit rows, storage objects. Reference data kept (1 university, 3 email rules, 37 interests,
  30 permissions, 124 role permissions, 1 university organization-limits row). DEV history
  2400–2800 matches files. PROD not touched.

## Jalen: remove the phone number from organization contact details (2026-12-08, ~12:44 PM ET) [pt31u]

- Edited migration `2800` (Phase 6 isn't on PROD) so `organization_contacts` never has a
  `contact_phone` column or check; its not-empty check, the copy from `organizations`, the
  contact guard and `list_pending_organization_contacts` no longer mention phone. `2500` still
  creates `organizations.contact_phone` and `2800` still drops it when contact details move.
- DEV: applied only the difference (drop the column and its check, rebuild the not-empty
  check, replace the guard and the pending-list function) and rewrote the stored `2800`
  statement to the edited file, so DEV history matches the files without a new version.
- App: removed the Phone field from the organization form, the phone row on the profile, the
  phone line in the admin contact review, and the phone validation and types.
- Tests, e2e, docs updated.
