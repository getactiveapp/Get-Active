# Phase 11 progress log (ALUMNI / ACTIVE ALUM)

Branch `phase-11-alumni` (from `origin/phase-10-admin` 9f1b57b), worktree `/workspace/Get-Active-p11`.
Draft PR into `phase-10-admin`. DEV only (vewkyqyamwawyxflxiln). Never PROD (lqtbkuqvoiiljmnoixei)
until Jalen approves. Main untouched, nothing merged. Spec copy: `/workspace/getactive-spec/app.txt`.
Started 2026-12-14 12:28 PM ET after Jalen's "Go for it".

Spec: §8 account types, §13 Alumni, §14 Active Alum, §22 attendance (Active Alum), §26 posts (Active
Alum post), §42 University Admin dashboard "Alumni and Active Alum", §43 analytics, §45 "Subscription/
billing information", §52 "Premium access must be determined by verified backend subscription state",
§54 Active Alum subscriptions, §60 "ALUMNI — How do I stay connected to my school?", roadmap line 559
("Alumni experience, Active Alum experience, enhanced alumni engagement").

## Gap analysis (what already exists from Phases 1-10)

| Area                         | Already built                                                                                                          | Gap                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Alumni sign-up, verification | Alumni sign up with any email + graduation year; University Admin verifies (Verify accounts)                           | –                                                                            |
| Alumni permissions           | `alumni` / `active_alum` role permissions (view, RSVP, check in, HYPE MAN, Yard, Next Door; Active Alum creator tools) | –                                                                            |
| Alumni audience rule         | Alumni see school events/posts/orgs/Yard listings only; Active Alum events are school events                           | No alumni-specific events (homecoming, reunions)                             |
| Alumni profile               | Graduation year on the profile                                                                                         | No degree / major / city / industry / employer; no way to find fellow alumni |
| Active Alum                  | Role exists; can't be granted at all (needs a "verified paid subscription")                                            | No membership state, no way to become Active Alum, no expiry                 |
| Alumni home                  | Same Home as everyone                                                                                                  | No alumni hub                                                                |
| Admin                        | Alumni counts in university analytics                                                                                  | No alumni engagement numbers, no Active Alum management                      |

## Plan

Migrations (numbered after `20261207004500`):

1. `20261207004600_alumni_profiles_and_network.sql`: `alumni_profiles` (owner-written, RLS, guard trigger),
   opt-in Alumni Network RPC `alumni_network(search, class_year, industry, limit, offset)` for verified
   Alumni / Active Alum and University Admins of the same school; blocks respected; no contact details.
2. `20261207004700_active_alum_memberships.sql`: `alumni_memberships` (complimentary / stripe / app_store /
   google_play; clients can only read their own; admins read their school), account type follows the
   membership (trigger + hourly pg_cron `get-active-alumni-memberships`), `admin_set_active_alum`
   (users.manage, reason, never self, can't end paid memberships), audit + Account notices.
3. `20261207004800_alumni_events_hub_analytics.sql`: `events.alumni_event` + `events.reunion_class_year`
   (school events only), `alumni_hub()`, `alumni_engagement_analytics(days)` (analytics.view_university;
   totals only; class decades under 5 members grouped), `admin_alumni_memberships()`.

App: `src/features/alumni`, Alumni hub (`/alumni`), alumni profile editor, Alumni Network, Active Alum
status screen, admin Alumni screen (analytics + memberships), Active Alum section on the admin member page,
Alumni event switch + reunion year in the event form, Alumni event badge on event pages, entry points in
Profile and Dashboard.

Tests: `supabase/tests/alumni_test.sql` (in `run-local.sh`), Jest, `scripts/e2e-dev-phase11.mjs`,
docs `docs/ALUMNI.md`.

## Done

- Migrations 4600-4800 written; `supabase/tests/alumni_test.sql` (74 checks) added to `run-local.sh`.
  All database suites pass locally (local Postgres 17 at `/workspace/ga-pgdata-p11`, port 54329; the box
  had been replaced, so the server package was reinstalled and a fresh data directory created).
- Applied to DEV with the MCP (2026-12-14 12:36 PM ET). The MCP stamps the run time (UTC) as the version;
  the history table was not edited:

  | Repo file                                   | DEV version    |
  | ------------------------------------------- | -------------- |
  | 20261207004600_alumni_profiles_and_network  | 20261214173648 |
  | 20261207004700_active_alum_memberships      | 20261214173651 |
  | 20261207004800_alumni_events_hub_analytics  | 20261214173655 |
  | 20261207004900_alumni_membership_delete_fix | 20261214175231 |

- Commit `5868e2d`: `src/features/alumni` (API, form validation, parsers, labels), screens `/alumni`
  (hub), `/alumni/profile`, `/alumni/network`, `/alumni/active-alum`, `/admin/alumni`; Active Alum card on
  `admin/members/[id]`; Alumni event switch + reunion year in the event form (school hosts only) and a
  badge on event pages; "Alumni hub" on Profile for alumni; "Alumni" in Dashboard > Manage for Faculty /
  admins. `src/types/database.ts`: generated from DEV, only additions (hand-made
  `organization_contacts.university_id` insert field kept). Jest: 13 unit + 10 screen tests; `npm run
verify` 40 suites / 387 tests.
- Draft PR #12 (https://github.com/getactiveapp/Get-Active/pull/12) into `phase-10-admin`.
- DEV e2e `scripts/e2e-dev-phase11.mjs` (+ `.sql` setup/teardown): **50/50 passed** (2026-12-14 ~12:50 PM
  ET). The teardown then failed: deleting all e2e users in one statement hit the membership trigger (the
  admin's granted_by / ended_by set-null re-ran the "same university" check after the member's profile was
  gone). Fixed in `20261207004900_alumni_membership_delete_fix.sql` (check only on create / move; trigger
  only on status columns), reproduced before/after locally, regression check added to `alumni_test.sql`
  (75 checks), applied to DEV, teardown re-run: DEV back to 0 users / profiles / events / registrations /
  notifications / audit rows / alumni profiles / memberships / admins / activity days.
- pg_cron `get-active-alumni-memberships` (`7 * * * *`) is scheduled on DEV.

## Decisions (for Jalen)

Where the spec left room, these are the safest defaults picked. Each can be changed later.

1. **The Alumni Network is opt-in and off by default.** Alumni appear only after they switch on "Show me in
   the Alumni Network". Only verified Alumni / Active Alum of the same school and University Admins can
   browse it. It shows name, class year, study and work (whatever the person filled in). It never shows
   email, phone or location, and it has no messaging or following. Students, Faculty and Staff can't
   browse it. Blocked people don't see each other.
2. **Active Alum follows the backend membership, not a setting in the app.** The spec says premium access
   must come from a verified subscription (§52). Paid sign-up (Stripe, or App Store / Google Play in-app
   purchase) is **not built**. It needs store / Stripe accounts and a decision on which one (Apple and
   Google usually require in-app purchase for digital memberships sold inside the app). Until then a
   University Admin can grant a **complimentary** Active Alum membership from the member's page: a reason
   is required, the end date is optional (no end / 6 months / 1 year), and every grant or end is audited
   and tells the member. Admins can't grant themselves and can't end a paid membership.
3. **Only "active" counts.** A "past due" paid membership does not keep Active Alum. Memberships past their
   end date are expired every hour and the account goes back to Alumni. Events and posts the person
   already made stay up.
4. **Alumni events and reunions are school events only** (University Admin, Faculty, Staff or Active Alum
   hosts), so an Active Member's organization can't label its event "Alumni". A reunion year can't be in
   the future.
5. **Alumni analytics are totals only**, for people who can see university analytics. Class decades with
   fewer than 5 people are grouped so no one can be singled out.
6. **Industries come from a fixed list** (so filters work); every alumni profile field is optional.
7. **Alumni email doesn't have to be a school email** (unchanged from Phase 4). Alumni still need a
   University Admin to verify them before they see the network or the hub.

## Next

Screenshots (sample data, then cleanup), PR text, CI.
