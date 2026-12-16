# Phase 14 — Full testing & optimization (DEV only)

Approval: Jalen, "Yes start it" (Dec 16, 2026, 12:44 AM ET, t72u). Branch `phase-14-testing`, stacked on `phase-13-safety`. Nothing applied to PROD.

## DEV migration versions

| File                                   | DEV version    |
| -------------------------------------- | -------------- |
| 20261207005900_query_performance.sql   | 20261216060319 |
| 20261207006000_privilege_hardening.sql | 20261216060322 |

## Performance (local Postgres, 6k-member campus seed; before → after)

- search_campus 28,335 ms → 146 ms; posts page 5,989 → 13.6 ms; campus_feed for_you 4,412 → 156 ms
- search_events 250–270 → 3–21 ms; recommended_events 263 → 12 ms; upcoming events 244 → 2 ms; Yard deep page/search ~5,500 → 7 / 1 ms
- Cause: 20 SELECT RLS policies called has_permission / is_blocked_between once per row. Now computed once per query (`private.permission_universities`, `private.blocked_ids`, `private.yard_restricted_ids`). A DB test now fails if a per-row check comes back.
- Client: my_permissions was requested by every screen (Home made 3 calls). Shared 60 s cache → 1 call. Signed image URLs now use a stable cache key.
- Not changed: friend_finder_candidates ~355 ms (acceptable).

## Security

- Anon had full table grants on 5 public tables (RLS still blocked rows). Revoked; anon keeps SELECT on universities and email rules only. TRUNCATE/TRIGGER/REFERENCES removed from client roles; default privileges fixed for future tables.
- Edge Functions probed on DEV: hype-man, yard-submit, active-alum-billing reject no/anon/forged tokens (401); stripe-webhook rejects bad signatures (400).
- Bundle scan: no secret keys (only the public DEV URL and anon key). npm audit: 22 moderate, all in dev/build tooling (jest, @expo/fingerprint); the suggested fix is a downgrade, so not applied.
- Advisors (DEV) before → after: security `authenticated_security_definer_function_executable` 88 → 88, `auth_leaked_password_protection` 1 → 1; performance `unused_index` 30 → 29.

## Bugs found and fixed (with tests)

1. Permissions cache (introduced this phase, caught on the emulator): a screen left open past 60 s could get stuck on "Loading…" (seen on University analytics / Campus settings). Screens now keep the last answer and refresh in the background. Test: use-permissions-ttl.test.tsx.
2. Social showed "Social opens after verification" to verified members while permissions loaded, and also on a load error. It now shows loading, or an error with Try again.
3. New event showed "Event creation isn't available" to creators (seen as Active Alum) while permissions loaded. It now waits, and shows Try again on error.
4. The Dashboard locked/loading/error states had no themed background (white text on light grey in dark mode). Tabs now have a themed scene background, and the states sit in Screen. Permission errors show Try again instead of "locked".
5. I'm Here opened from a notification or link without location permission was a dead end ("Something went wrong… go back"). It now asks for permission there, titles it "Location is off", and offers Open Settings when location is blocked or turned off.
6. Touch targets under 48 dp: chips (40 → 48), radio chips on Review reports and Suspensions (36 → 48), the HYPE MAN options button (22 → 48), and Android switches (27 → 48).
7. Stale e2e scripts were updated to current rules: phases 3, 4, 6 and 8 (paid membership needed to host or lead, always-on event reminders, search also lists the organization, HYPE MAN now set up on DEV).

## Tests

- DB suite (local): 1,462 checks pass, including 34 new in phase14_test.sql (policy equivalence, blocked/restricted Yard sellers, geofence edge cases, no stored coordinates, grants, per-row regression guard).
- Jest (npm run verify: typecheck, lint, prettier, jest): 52 suites, 499 tests, all pass.
- DEV e2e: phase 3 21/21, 4 48/48, 5 56/56, 6 81/81, 7 62/62, 8 51/51, 9 (part 1) 71/71, 10 65/65, 11 50/50, 12 39/39, 13 49/49, Stripe test mode 92/92 (685 checks). Phase 9 part 2 (pg_cron auction close) was not run.

## Android walkthrough (emulator, API 25 ARM image, release build)

Student, Active Member, Alumni, Active Alum, Faculty, Staff and University Admin, in light and dark mode. Screenshots are in /workspace/screenshots-getactive/phase14/ (best picks at the top level, everything in raw/). Location permission was tested denied and granted. Stripe: the Active Alum button creates a real test-mode Checkout session ($7.99), but the emulator's Chrome 55 can't render Stripe Checkout. Card entry is covered by the Stripe e2e and needs a real phone.
Limits: this emulator runs ARM translation, so timings (cold start ~15 s) are not representative. Faculty and Staff screens were partly captured because automated sign-in kept failing. The 1.3× font-scale capture did not finish.

## iOS (no Xcode here)

iOS JS export builds (4.7 MB Hermes). Config was reviewed: plist permission strings, bundle IDs, supportsTablet false, non-exempt encryption false. Needs a real device or TestFlight:

- location prompts, Always upgrade, geofence arrival check-in (only Always permission; no background mode)
- Precise Location off → low_accuracy message
- push permission and delivery
- camera and photo pickers
- keyboard avoiding on forms
- Stripe Checkout in Safari and the return to the app
- Dynamic Type
- VoiceOver labels
- mocked-location detection, which is Android only

## Remaining launch blockers

- The Stripe live-key setup is parked (Jalen's decision).
- Real-device runs on iOS and a modern Android phone (Checkout, push, geofencing, font scaling).
- Leaked-password protection is off in Supabase Auth (an advisor warning; dashboard setting).
- 88 SECURITY DEFINER RPCs are executable by signed-in users by design (each checks permissions inside). A full per-function review is listed as follow-up.
- Leftovers on DEV from the e2e Phase 9 run, waiting for approval to delete: 9 Yard audit rows, 5 orphaned test photos in yard-photos (which need the Storage API), and the CSU Yard boundary, still at 2000 m instead of 1500 m.

## PROD rollout (approved by Jalen, Dec 16, 2026, 11:30 AM ET, t75u: "Yes i approve,as long as the app runs smoothly")

| File                                   | DEV version    | PROD version   |
| -------------------------------------- | -------------- | -------------- |
| 20261207005900_query_performance.sql   | 20261216060319 | 20261216163200 |
| 20261207006000_privilege_hardening.sql | 20261216060322 | 20261216163204 |

Both were applied with the exact file contents; the md5 of the stored statements matches the files (c73a934b…, be96075f…). The migration history was not edited.

PROD smoke test (rolled-back transactions with a temporary verified admin; PROD has 0 users and 0 content rows, and still had 0 afterwards):

- All key RPCs ran without errors: search_campus, campus_feed (for_you and latest), yard_browse, search_events, recommended_events, my_permissions (31), dashboard_overview, university_analytics, hype_man_viewer. Server time was 20–61 ms each on the empty database.
- Anon can SELECT only universities and university_email_rules, and can call check_signup_email. interests, notification_preferences, notifications and profile_interests deny anon. No TRUNCATE, TRIGGER or REFERENCES grants remain for anon or authenticated.
- EXPLAIN: the events list uses events_published_start_idx and notifications uses notifications_user_created_idx. Small tables use sequential scans, which the planner prefers. This migration adds no new indexes; it rewrites policies. 0 SELECT policies still call has_permission or is_blocked_between per row.
- All 8 cron jobs are active, with 0 failures in the last 24 h.
- hype-man v3 is ACTIVE: OPTIONS returns 200, and a call without auth or with a forged token returns 401.

PROD advisors: before, security had authenticated_security_definer_function_executable 88 and performance had unused_index 147. After, security still has 88 and performance has unused_index 128 (19 indexes were used by the smoke queries). Nothing else is flagged.
