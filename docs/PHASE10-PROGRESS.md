# Phase 10 progress log (FACULTY / STAFF / UNIVERSITY ADMIN)

Branch `phase-10-admin` (from `origin/phase-9-the-yard` b94deff), worktree
`/workspace/Get-Active-p10` (the main clone `/workspace/Get-Active` stays on `phase-9-the-yard`
for the other worker). Draft PR into `phase-9-the-yard`. DEV only (vewkyqyamwawyxflxiln). Never
PROD (lqtbkuqvoiiljmnoixei). Main untouched, nothing merged. Spec copy:
`/workspace/getactive-spec/app.txt`.

Spec: §10 Faculty, §11 Staff, §15 University Admin, §22 attendance visibility, §42 University
Admin dashboard, §43 analytics, §44 security & moderation (audit logs), §46 multi-university,
roadmap line 558 ("Dashboards, analytics, event management, attendance, moderation, university
management"). University announcements are Phase 12 (§32, roadmap line 560), so not built here.

## Gap analysis (what already exists from Phases 1-9)

| Area (§42/§43)                | Already built                                                                                                                        | Gap                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Users and roles               | `review_affiliation` queue (Verify accounts), `university_admins` + `user_permission_grants` tables with RLS + audit triggers        | No member directory, no UI to appoint/remove admins or grant the "when authorized" permissions, no faculty↔staff fix, no unverify    |
| Events and attendance         | Faculty/Staff create & manage own events, `events.manage_any` for admins, host attendance list, admin remove check-in, manual review | No university-wide event list for admins; no way to undo a wrong removal; no correction history on the event                         |
| Organizations, Active Members | AM application review, org suspend/restore, contact review, org limits table                                                         | No admin screen for the limits; no entry point that gathers these                                                                    |
| Alumni / Active Alum          | Alumni verification in Verify accounts                                                                                               | Counts in analytics (Active Alum can't be granted until Stripe)                                                                      |
| Posts and reports, Moderation | Social reports (`review-reports`), Yard queue (`/yard/review`), Yard restrictions                                                    | No single hub with counts; queues are scattered in Profile                                                                           |
| Campus info, settings         | `universities` row (name, timezone, campus centre, Yard boundary), email rules, RLS for admins                                       | No admin screens; direct updates to universities / email rules / org limits are not audited                                          |
| Analytics                     | Creator analytics (`my_event_analytics`, `organization_analytics`, aggregate only, Phase 6)                                          | No university-wide analytics for Faculty/Admins (active users, participation, trends, popular events, org/post engagement, activity) |
| Audit records                 | `audit_log` (append-only, `audit_log.view`)                                                                                          | No viewer                                                                                                                            |

## Who gets what (backend-enforced; UI only mirrors it)

| Capability                                                                                         | Faculty                                            | Staff           | University Admin                   | Others                                |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------- | ---------------------------------- | ------------------------------------- |
| Dashboard tab                                                                                      | ✓                                                  | ✓               | ✓                                  | –                                     |
| Own events: create/manage, own analytics, AI tips                                                  | ✓ (existing)                                       | ✓ (existing)    | ✓                                  | AM / Active Alum keep Profile entries |
| University-wide analytics (`analytics.view_university`)                                            | ✓ (default)                                        | only if granted | ✓                                  | –                                     |
| All-events list (`events.manage_any` / `attendance.view_university` / `analytics.view_university`) | counts only                                        | if granted      | ✓                                  | –                                     |
| Attendance names                                                                                   | own events only                                    | own events only | ✓ (any event)                      | own events (creators)                 |
| Remove / reinstate check-in, manual review                                                         | –                                                  | –               | ✓                                  | –                                     |
| Moderation hub queues                                                                              | only queues they're granted (e.g. AM applications) | same            | ✓                                  | –                                     |
| Members & roles, grants, appoint admins                                                            | –                                                  | –               | ✓ (`users.manage`, `roles.manage`) | –                                     |
| University profile, campus centre & boundary, email rules, org limits                              | –                                                  | –               | ✓ (`university.manage_settings`)   | –                                     |
| Audit log                                                                                          | –                                                  | –               | ✓ (`audit_log.view`)               | –                                     |

## Plan

Migrations (DEV via MCP; numbered after `20261207004000`):

1. `20261207004100_admin_activity_and_analytics.sql`
   - `private.member_activity_days` (user, university, day; no time, no location) +
     `public.record_activity()` (verified members, once per day, app foreground) + daily pg_cron
     retention (400 days) + account-deletion cascade.
   - `public.university_analytics(p_days)` (`analytics.view_university`): active users
     (DAU/WAU/MAU, active in period), members by account type, new members, event registrations,
     verified check-ins, show-up rate, event likes, student participation, popular events,
     organization engagement, post engagement, campus activity (Yard, HYPE MAN, Next Door), weekly
     trends. Aggregate counts only.
   - `public.dashboard_overview()`: queue counts, each only when the caller holds that queue's
     permission (null otherwise).
2. `20261207004200_admin_members_and_roles.sql`
   - `admin_list_members`, `admin_member` (users.manage), `admin_set_university_admin`,
     `admin_grant_permission`, `admin_revoke_permission` (roles.manage), `admin_change_account_type`
     (faculty↔staff), `admin_revoke_verification` (users.manage). Validation trigger on
     `university_admins` (verified same-school Faculty/Staff; never zero admins) so direct RLS
     writes follow the same rules. Notifications to the member; audit with reasons.
3. `20261207004300_admin_university_settings.sql`
   - Audit + validation triggers on `universities` (timezone, centre, boundary), email rules
     (keep at least one Student rule) and org limits, so every settings change is audited
     whichever path wrote it. `admin_audit_log(category, before, limit)` viewer RPC.
4. `20261207004400_admin_events_attendance.sql`
   - `admin_event_list(scope, search, limit, offset)` with aggregate counts;
     `reinstate_attendance(attendance_id, reason)` (University Admin, audited, member notified);
     `attendance_corrections(event_id)` (admins; from the audit log).

App: Dashboard tab (role-aware sections), `admin/analytics`, `admin/moderation` (hub linking the
existing queues), `admin/members` + `admin/members/[id]`, `admin/university` (profile, campus
centre + boundary map, org limits), `admin/email-rules`, `admin/events`, `admin/audit`; event
attendance screen gets Reinstate + correction history; `record_activity` on app foreground.

Tests: `supabase/tests/admin_test.sql` (denials for every role + anon + other-school admin),
Jest for the feature/screens, `scripts/e2e-dev-phase10.mjs`, docs `docs/ADMIN.md`.

## Decisions (defaults to confirm with Jalen)

These match what is built on DEV. Reply with any you want changed.

1. **University analytics:** Faculty see the university-wide analytics by default. Staff see them only if an admin gives them access. The numbers are totals only and never show names, emails or locations.
2. **Attendance names:** Faculty and Staff see who checked in only for events they host. University Admins can see the names for any event. The admin "All events" list shows counts only.
3. **Roles and settings:** only University Admins can appoint or remove admins, give or take away extra access, switch someone between Faculty and Staff, remove verification, and change campus settings, email rules and organization limits. Admins can't give extra access to themselves, and every change needs a reason and is recorded in the audit log.
4. **At least one admin:** a school always keeps at least one University Admin. An admin can step down only if another admin remains.
5. **Active members and activity data:** "active members" in analytics counts people who opened the app. Only the day is saved (no time or location), and it is deleted after 400 days.

## Done

- Migrations 4100-4400 written, `supabase/tests/admin_test.sql` added to `run-local.sh`
  (183 checks; all suites 1,110 locally). Commit `c83d70f`.
- Applied to DEV with the MCP (2026-12-09 ~9:26 AM ET). The MCP stamps the run time as the
  version; the history table was not edited:

  | Repo file                                            | DEV version    |
  | ---------------------------------------------------- | -------------- |
  | 20261207004100_admin_activity_and_analytics          | 20261209142634 |
  | 20261207004200_admin_members_and_roles               | 20261209142640 |
  | 20261207004300_admin_university_settings             | 20261209142641 |
  | 20261207004400_admin_events_attendance               | 20261209142644 |
  | 20261207004500_permission_grant_validation_on_change | 20261209160449 |

  pg_cron `get-active-activity-retention` (`17 7 * * *`) scheduled on DEV. Security advisors:
  only the expected `authenticated_security_definer_function_executable` notices for the 14 new
  RPCs (each checks auth/permission itself) plus the existing leaked-password notice.

- `src/types/database.ts`: the 14 new RPC signatures merged from the DEV-generated types (rest of
  the file, including the hand-made `organization_contacts.university_id` insert field, kept).
- Note: another worker is also using DEV (a `profile.privileged_change` audit row appeared at
  9:21 AM ET, before these migrations). Cleanup must only delete DEMO/E2E rows created here.

## Next

App: feature module `src/features/admin`, Dashboard tab, admin screens, attendance reinstate.

- Commit `fbfe591`: feature module `src/features/admin` (API wrappers for the 14 RPCs, response
  parsing, labels, `use-record-activity` foreground hook). Not yet wired into any screen.
- No uncommitted Phase 10 work was left behind: both worktrees (`/workspace/Get-Active` on
  `phase-9-the-yard`, `/workspace/Get-Active-p10` on `phase-10-admin`) were clean apart from the
  react-native bump below, and `git stash list` was empty.

## CI fix: expo-doctor react-native patch (2026-12-09 ~10:40 AM ET)

- CI failed at `npx expo-doctor` because Expo SDK 58 now expects react-native 0.88.2 (repo had
  0.88.1): runs 48324247923 (phase-9), 48322207078 / 48324218638 / 48324674164 (phase-10).
- Fixed on `phase-9-the-yard` in `65f47a4` (react-native 0.88.2 + lockfile), then merged into
  `phase-10-admin` (merge commit `857e0d4`; the follow-up `git pull --rebase` replayed it as `d9eef5a` + `c1dfac9`, same content, no force-push). No check disabled, skipped or excluded.
- Local on phase-10 after the merge: expo-doctor 20/20, `npm run verify` green (37 suites,
  352 tests), iOS + Android `expo export` OK, `PGHOST=/tmp PGPORT=54329 PGUSER=postgres
supabase/tests/run-local.sh` → all database checks passed.

## App screens (2026-12-09, afternoon ET)

- `17400fe`: Dashboard tab (role-aware: Needs attention queues for admins, Your events for
  hosts, University last-30-days card for Faculty/admins, Manage links), `admin/analytics`,
  `admin/moderation`, `admin/members` + `admin/members/[id]`, `admin/university`,
  `admin/email-rules`; `useRecordActivity` wired in the root navigator (signed-in app users only).
  The Dashboard tab button is hidden for other roles (`tabBarItemStyle display:none`, not
  `href: null`, so a cold-start link to /dashboard isn't bounced while permissions load); the
  screen itself refuses other roles and every number comes from permission-checked RPCs.
- `3c5635d`: `admin/events` (counts only), `admin/audit` (categories, paging), attendance screen
  Restore check-in (admins) + correction history (admins with audit_log.view).
- Tests: `src/__tests__/admin.test.tsx` (11) + reinstate test in `attendance.test.tsx`.
  `npm run verify`: 38 suites, 364 tests.

## Next (updated)

E2E script on DEV, `docs/ADMIN.md`, emulator screenshots, DEV cleanup, Decisions, PR text. (All done in the wrap-up below; awaiting Jalen review.)

## Wrap-up (2026-12-09, ~11:45 AM ET)

- Screenshots added: `/workspace/screenshots-getactive/phase10/10-moderation-hub-light.png`,
  `11-dashboard-admin-dark.png` (existing release build on emulator `ga25gms`, port 5570; no
  rebuild). Stray `cur1.png`, `cur2.png`, `tmp.png` deleted. Emulator shut down.
- DEV cleaned back to reference data. Before → after: users 12 → 0 (all DEMO `de300000-*`
  screenshot users; no E2E `e2e00000-*` users were left), profiles 12 → 0, events 6 → 0,
  attendance 16 → 0, registrations 36 → 0, notifications 14 → 0, audit log 24 → 0, activity days
  405 → 0, university admins 2 → 0, permission grants 2 → 0, listings 0 → 0, reports 0 → 0,
  storage objects 0 → 0 (nothing to delete through the Storage API).
- Campus settings: the Yard boundary was already 1,500 m; the 3 email rules (Student
  `centralstate.edu` + `.csu`, Faculty, Staff `centralstate.edu`) were unchanged. The organization
  limit "max officers per organization" had been changed from 5 to 6 by the DEMO admin, so it is
  back to 5.
- Reference data kept: 1 university, 37 interests, 30 permissions / 124 role permissions, 3 email
  rules, 1 org-limit row, 1 nearby university, 36 Yard categories, 342 screen terms. pg_cron jobs:
  event reminders, check-in open, yard auctions, activity retention.
- PROD untouched. Nothing merged.

## PROD deployment (2026-12-09, 2:15 PM ET)

- Jalen approved Phase 10 with the five decisions above as written: message t53u, "I approve",
  Dec 9 2026 2:14 PM ET.
- Before: PROD (lqtbkuqvoiiljmnoixei) ended at `yard_offer_notification_copy` (20261209135102);
  none of 4100-4500 were applied.
- Applied all five to PROD with the MCP `apply_migration`, in order, using the exact SQL from the
  repo files and the same names. All succeeded. The MCP stamps the run time as the version; the
  history table was not edited:

  | Repo file                                            | PROD version   | DEV version    |
  | ---------------------------------------------------- | -------------- | -------------- |
  | 20261207004100_admin_activity_and_analytics          | 20261209191504 | 20261209142634 |
  | 20261207004200_admin_members_and_roles               | 20261209191510 | 20261209142640 |
  | 20261207004300_admin_university_settings             | 20261209191513 | 20261209142641 |
  | 20261207004400_admin_events_attendance               | 20261209191517 | 20261209142644 |
  | 20261207004500_permission_grant_validation_on_change | 20261209191520 | 20261209160449 |

  (The PROD versions are UTC: 19:15 UTC = 2:15 PM ET.)
- pg_cron `get-active-activity-retention` (`17 7 * * *`) is scheduled and active on PROD, next to
  event reminders, check-in open and yard auctions.
- `user_permission_grants_validate` now fires on `insert or update of user_id, university_id,
  permission` (4500).
- No edge functions or secrets are needed for Phase 10 (no changes under `supabase/functions`).
- Security advisors: 70 warnings, all `authenticated_security_definer_function_executable`
  (was 56). The 14 new ones are the Phase 10 RPCs (`record_activity`, `university_analytics`,
  `dashboard_overview`, `admin_list_members`, `admin_member`, `admin_set_university_admin`,
  `admin_grant_permission`, `admin_revoke_permission`, `admin_change_account_type`,
  `admin_set_verification`, `admin_audit_log`, `admin_event_list`, `reinstate_attendance`,
  `attendance_corrections`); each checks auth/permission itself. Same as DEV.
- Performance advisors: unchanged from Phase 9 (3 INFO unindexed foreign keys, 9 WARN multiple
  permissive policies). INFO unused indexes 117 → 118: the new
  `member_activity_days_university_day_idx`, expected on an empty database.
- RLS: `public.university_admins`, `public.user_permission_grants` and `public.audit_log` have RLS
  enabled. The new `private.member_activity_days` has RLS off, like every other `private` table;
  only `postgres` has table privileges on it (revoked from public, anon, authenticated).
- PROD after: 0 auth users, 0 activity rows. No test data was created on PROD.
- PR #11 is still a draft. Nothing merged. Main untouched.
