# Phase 12 progress log (NOTIFICATIONS & ENGAGEMENT)

Branch `phase-12-notifications` (from `origin/phase-11-alumni` c148c8d), worktree `/workspace/Get-Active-p12`.
Draft PR #13 (https://github.com/getactiveapp/Get-Active/pull/13) into `phase-11-alumni`. DEV only
(vewkyqyamwawyxflxiln). Never PROD (lqtbkuqvoiiljmnoixei) until Jalen approves. Main untouched, nothing merged.
Spec copy: `/workspace/getactive-spec/app.txt`. Started 2026-12-14 after Jalen's "Stripe is fine and yes
phase 12 is good to start" (t57u).

Spec: §32 Notifications (event reminders and event-start notifications; I'm Here availability and
attendance confirmation; organization, Faculty/Staff and Active Alum posts; event changes; university
announcements; shared posts; appropriate HYPE MAN recommendations; user-controlled notification
preferences), roadmap line 560 ("Push notifications, reminders, attendance, social, university
announcements").

## What was built (plain language)

- **Push notifications.** Everything that already showed up in the app's Notifications list can now also
  arrive as a push on the member's phone. The database sends pushes through the Expo push service once a
  minute (pg_cron + pg_net), checks Expo's answer and later its delivery receipts, and records every
  result. Nothing is marked sent unless Expo accepted it. Phones that Expo reports as gone (app removed)
  are turned off. Signing out removes that phone, and a shared phone only gets the notifications of
  whoever signed in last.
- **Notification settings.** Each member can turn pushes off for all their phones, turn push off for
  one kind of notification at a time (in-app stays on), and set **quiet hours** in campus time (default
  10 PM to 7 AM when switched on). Pushes held during quiet hours arrive when quiet hours end; event
  reminders and attendance notices that would be late stay in the app only.
- **Lock-screen privacy.** Pushes never include location. Account, attendance and Yard pushes only say
  "Open Get Active for the details."
- **University announcements.** University Admins (and Faculty / Staff they give `announcements.send`
  to, with a reason) can send an official announcement to everyone at the school or to chosen account
  types. Members see the announcements meant for them in Profile > University announcements and get a
  notification that opens it. Senders see a history (who reached, opened, pushes delivered / failed) and
  can withdraw an announcement with a reason, which hides it and removes its notifications. Every send
  and withdrawal is in the audit log. At most 10 announcements per school per 24 hours.
- **New-post notifications.** When an organization, Faculty / Staff, a University Admin or Active Alum
  posts, members who are going to an upcoming event from that host hear about it (at most once per host
  per day). No following.
- **Weekly HYPE MAN picks.** Monday 9 AM campus time, members with interests get one notification about
  up to 3 upcoming events in the next 7 days that match their interests and that they aren't going to.
  Nothing is sent when nothing matches.
- **Push delivery totals.** On the sender Announcements screen: phones with push, delivered, waiting and
  failed pushes for the last 7 days, with plain-language failure reasons. Totals only, never tokens.

## Migrations (DEV)

Applied to DEV with the MCP (2026-12-14, 2:48 PM ET). The MCP stamps the run time (UTC) as the version;
the history table was not edited. The md5 of each stored statement matches the repo file.

| Repo file                               | DEV version    |
| --------------------------------------- | -------------- |
| 20261207005000_push_notifications       | 20261214194842 |
| 20261207005100_university_announcements | 20261214194846 |
| 20261207005200_engagement_notifications | 20261214194849 |

pg_cron on DEV: `get-active-push-dispatch` (`* * * * *`, `select private.dispatch_push()`) and
`get-active-hype-man-picks` (`5 * * * *`, `select private.send_hype_man_picks()`), both active, next to
event reminders, check-in open, yard auctions, activity retention and alumni memberships. pg_net and
supabase_vault are installed on DEV. Phase 12 adds **no edge functions** (push goes straight from the
database to Expo through pg_net).

## Done

- Commit `0beda05`: migrations 5000-5200 + `supabase/tests/notifications_test.sql` (in `run-local.sh`).
- Commit `56e3b01`: app work: `src/features/push` (registration, device state, settings), push sync on
  sign-in, `notification-settings` (master push switch, quiet hours, per-category push switches),
  `src/features/announcements`, member screens `/announcements` and `/announcements/[id]`, sender screen
  `/admin/announcements` (composer with audience, Review, delivery totals, history, withdraw), entry in
  Profile and Dashboard, `expo-notifications`, tests.
- Commit `f847ff3`: DEV e2e `scripts/e2e-dev-phase12.mjs` + `scripts/e2e-dev-phase12.sql`.
- CI run 49380120793 failed only at prettier on `scripts/e2e-dev-phase12.mjs`; fixed with
  `prettier --write` (spacing only).
- `npm run verify`: typecheck, lint, prettier OK; 42 suites / 403 Jest tests passed.
- Local database suites (`run-local.sh`, Postgres 17): all passed, including `notifications_test.sql`.
- DEV e2e: **39/39 passed** (2026-12-14 ~3:58 PM ET), including a real round trip through the Expo push
  service: the dispatcher sent the push, Expo answered `DeviceNotRegistered` for the well-formed token
  with no device, the failure was recorded and the token turned off. Plus the HYPE MAN picks SQL check:
  first run sent 1 pick naming "E2E chemistry demo night", second run sent 0 (once a week).

## Decisions (for Jalen)

Where the spec left room, these are the safest defaults picked. Each can be changed later.

1. **Push is on by default for every kind of notification**, but only after the member allows
   notifications on their phone. Members can turn push off for all phones or for one kind at a time; the
   in-app notification always stays unless they turn that kind off in the app.
2. **Quiet hours are off by default.** When a member turns them on they start at 10 PM to 7 AM campus
   time (choices: 9 PM, 10 PM, 11 PM, midnight to 6, 7, 8 or 9 AM). Other pushes held overnight arrive
   when quiet hours end; event reminders and attendance notices that would be late stay in the app only.
3. **Pushes keep private details off the lock screen.** They never include location, and Account,
   attendance and Yard pushes only say "Open Get Active for the details."
4. **Only University Admins send university announcements by default.** An admin can give a Faculty or
   Staff member permission to send them (with a reason, recorded in the audit log). Students, Active
   Members and Alumni can't send them. A school can send at most 10 announcements in 24 hours.
5. **Announcements can be withdrawn, not edited.** Withdrawing needs a reason, hides the announcement
   and removes its notifications, and is recorded in the audit log.
6. **New-post notifications go to people going to the host's upcoming events**, not to followers (the
   app has no following). At most one per host per member per day.
7. **HYPE MAN picks are weekly, Monday 9 AM campus time**, only for members who picked interests, only
   about events matching those interests, and skipped when nothing matches.
8. **Push delivery totals are for the school's senders and admins only**, totals and error types, never
   phone tokens or names.

## What Jalen must provide for real push delivery on phones

Until these are in place the app still works: everything shows in the Notifications list, and the
settings screen says "Not available in this build yet".

1. **Expo account + EAS project id** for Get Active. Builds need `EAS_PROJECT_ID` set (it becomes
   `extra.eas.projectId`); without it phones can't get a push token.
2. **Android:** a Firebase project for the app, with `google-services.json` in the build, and the
   Firebase **FCM v1 service account key** uploaded to the Expo project (EAS credentials).
3. **iPhone:** an **APNs key** (.p8) from the Apple Developer account, uploaded to the Expo project (EAS
   credentials), with the Push Notifications capability on the app id.
4. **Optional:** Expo "enhanced push security" access token, stored in Supabase Vault on the project as
   `expo_push_access_token`; the dispatcher sends it if present.
5. **Development / preview builds** (not Expo Go) on real phones for testing; push does not work in
   Expo Go on Android.
6. The Phase 12 migrations must be on PROD (after approval) for PROD pushes.

## Open items

- Real push delivery on phones can't be tested until the items above exist. The emulator build has no
  EAS project id, so screenshots show "Not available in this build yet".
- Phase 12 is not on PROD. After approval: apply 5000-5200 to PROD (citing the approval), check advisors,
  record the PROD mapping.
- Stripe for paid Active Alum sign-up (after Phase 12; test key received).
- Still open from earlier phases: Supabase redirect URLs and email templates, first University Admin,
  bundle id and store accounts, PROD migration version reconciliation, real-device check-in testing,
  map tile provider, Open-Meteo commercial plan, Supabase token expiry (around Dec 15).

## Wrap-up (2026-12-14, ~4:05 PM ET)

- Screenshots in `/workspace/screenshots-getactive/phase12/` (release build on emulator `ga25gms`,
  port 5570; DEMO `de120000-*` sample accounts on DEV, removed afterwards):
  - `01-notifications-list-light.png`
  - `02-notification-settings-push-light.png`
  - `03-quiet-hours-light.png`
  - `04-per-category-push-switches-light.png`
  - `05-announcements-list-light.png`
  - `06-announcement-detail-light.png`
  - `07-announcement-composer-sender-light.png`
  - `08-push-delivery-totals-sender-history-light.png`
  - `09-sender-announcement-history-light.png`
  - `10-push-delivery-totals-sender-history-dark.png`
  - `11-announcement-composer-sender-dark.png`
  - `12-notification-settings-dark.png`
  - `13-quiet-hours-dark.png`
- DEV cleaned back to reference data. Before cleanup: 4 DEMO screenshot users (plus leftovers from the
  interrupted screenshot run). After the e2e and cleanup: 0 auth users, identities, profiles, events,
  registrations, attendance, posts, notifications, audit rows, university admins, permission grants,
  announcements, push tokens, push outbox rows, notification settings, HYPE MAN picks, profile interests,
  alumni profiles, memberships, activity days, storage objects, organizations, Yard listings, reports.
- Reference data kept: 1 university, 37 interests, 31 permissions / 125 role permissions (Phase 12 adds
  `announcements.send`), 3 email rules, 1 nearby university, 36 Yard categories, 342 Yard screen terms.
- PROD untouched. Nothing merged.

## PROD deployment (2026-12-14, 8:57 PM ET)

- Jalen approved the 8 Phase 12 notification decisions and Phase 12: message t64u, "I approve those 8
  notification decisions and i approve this and phase 12 and how can i send you the stripe key",
  Dec 14 2026 8:56 PM ET.
- Before: PROD (lqtbkuqvoiiljmnoixei) ended at `alumni_membership_delete_fix` (20261214193257); none of
  5000-5200 were applied.
- Applied all three to PROD with the MCP `apply_migration`, in order, using the exact SQL from the repo
  files (md5 of each stored statement matches the repo file) and the same names. All succeeded. The MCP
  stamps the run time as the version; the history table was not edited:

  | Repo file                               | PROD version   | DEV version    |
  | --------------------------------------- | -------------- | -------------- |
  | 20261207005000_push_notifications       | 20261215015735 | 20261214194842 |
  | 20261207005100_university_announcements | 20261215015738 | 20261214194846 |
  | 20261207005200_engagement_notifications | 20261215015742 | 20261214194849 |

  (The PROD versions are UTC: 01:57 UTC Dec 15 = 8:57 PM ET Dec 14.)

- pg_cron on PROD: `get-active-push-dispatch` (`* * * * *`, `select private.dispatch_push()`) and
  `get-active-hype-man-picks` (`5 * * * *`, `select private.send_hype_man_picks()`), both active. The
  dispatcher's first run succeeded. pg_net was installed by migration 5000. Phase 12 adds no edge
  functions and no secrets. Real pushes to phones still need the Expo / APNs / FCM items listed above.
- Smoke check: `public.push_tokens`, `public.notification_settings` and `public.university_announcements`
  exist with RLS enabled and `anon` has no access; `private.push_outbox` and `private.hype_man_picks_sent`
  are reachable only by `postgres`. The Phase 12 RPCs and triggers (`notifications_enqueue_push`,
  `posts_notify_new`) exist. The function definitions and grants in `public` + `private` on PROD hash
  identically to DEV (269 functions).
- Stripe migrations 5300 and 5400 were applied right after these (see `docs/ACTIVE-ALUM-STRIPE.md` on
  `active-alum-stripe`). Advisors after all five migrations, compared with the Phase 11 baseline:
  - Security: `authenticated_security_definer_function_executable` 75 -> 82. The 7 new ones are
    `register_push_token`, `unregister_push_token`, `send_university_announcement`,
    `withdraw_university_announcement`, `admin_announcements`, `admin_push_delivery_summary` and
    `my_active_member_status`; each checks the caller itself, and none is executable by `anon`. New WARN
    `extension_in_public`: pg_net is registered in `public` (its objects live in schema `net`). pg_net is
    not relocatable, so it was left as is; DEV has the same warning. Same 82 + 1 on DEV.
  - Performance: unindexed foreign keys 5 -> 5. Multiple permissive policies 11 -> 12 (the own-row and
    admin SELECT policies on `active_member_memberships`, the same pattern as earlier tables). Unused
    indexes 121 -> 135: 14 new indexes flagged on the empty database (push tokens / outbox,
    announcements, notification links, Stripe events / billing requests, Active Member memberships).
- PROD after: 0 auth users, 0 profiles, 0 push outbox rows. No test data was created on PROD.
- PR #13 is still a draft. Nothing merged. Main untouched.
