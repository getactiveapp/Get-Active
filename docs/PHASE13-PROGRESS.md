# Phase 13 progress log (SECURITY / PRIVACY / SAFETY)

Branch `phase-13-safety` (stacked on `active-alum-stripe`), worktree `/workspace/Get-Active-p13`.
Draft PR #15 into `active-alum-stripe`. Built and tested on DEV (vewkyqyamwawyxflxiln). Rolled out to
PROD (lqtbkuqvoiiljmnoixei) on 2026-12-16 after Jalen's approval (see "PROD rollout" below). Main
untouched, nothing merged. Started 2026-12-15 10:28 PM ET after Jalen's
"Start" (t68u). The Stripe live-key work is still parked and was not touched.

Spec roadmap line 561: "PHASE 13 — SECURITY / PRIVACY / SAFETY: Permissions, location privacy, security,
reporting, blocking, moderation, abuse prevention, AI safety."

## What was built (plain language)

- **Reporting everywhere.** Members can report a post, a member, an event, a Yard listing (existing flow)
  and a saved HYPE MAN reply. Reporters' names are never shown to the person reported.
- **Moderation queue.** University Admins see one queue (Profile > Moderation > Reports) with a badge
  for each kind, the report count and whether it is hidden. Actions: Dismiss, Remove post, Cancel event,
  Warn member, Mark resolved, plus an optional pause of the member's account (1, 3, 7 or 30 days, or until
  lifted). Every decision except Dismiss needs a note, and every decision goes into the audit log.
- **Paused accounts.** A new Paused accounts screen lists current pauses and lets an admin lift one with
  a note. A paused member sees a notice on Profile with the end date and reason.
- **Blocking that works both ways, enforced on the server.** Blocks now also apply to member-hosted
  events, search, alumni hub, HYPE MAN picks, The Yard bids and Next Door rows, as well as posts,
  profiles and Friend Finder.
- **Abuse limits.** An event is hidden for review after reports from 3 different members. New limits:
  40 event sign-ups a day and 30 blocks a day.
- **Location privacy.** Audited: the exact location is never stored; check-in keeps only distance and
  accuracy for 30 days. A new Privacy & safety screen explains this in plain words and shows each phone
  permission and how to change it.
- **Download my data / delete account.** Privacy & safety has "Download my data" (JSON, through the
  share sheet, 5 a day, audited) and the existing account deletion.
- **HYPE MAN safety.** Questions with phone numbers, emails, card numbers, SSNs or passwords are refused
  before anything is stored. Questions and answers go through moderation, which fails closed. Self-harm
  wording gets a fixed crisis answer with 988 and 911 buttons. Safety flags are saved with the turn.
- **Advisor fixes.** pg_net moved out of `public`, all foreign keys indexed, duplicate permissive policies
  merged.

## Product decisions

1. An event is hidden after reports from 3 different members. The host, admins and members already
   signed up still see it; the host is told it is under review; nobody new can sign up.
2. Reports about a member never hide that member automatically; an admin decides.
3. Blocks hide member-hosted events but not official university events. Members who already signed up
   keep access. Host attendee lists leave out blocked people; admins see everyone.
4. A pause lasts 1, 3, 7 or 30 days or until lifted. Paused: posting, liking and sharing; creating
   events and organizations; Friend Finder; Yard listings; announcements. Still allowed: browsing, event
   sign-ups and check-in, HYPE MAN, data export and deletion. University Admins can't be paused, and
   nobody can pause themselves.
5. Reporting a HYPE MAN reply shares the reply and the member's question with admins. If the member
   deletes that chat, the excerpts are cleared and the open report is dismissed.
6. HYPE MAN refuses questions that contain phone numbers, emails, card numbers, SSNs or passwords, before
   storing anything.
7. Moderation fails closed: if the moderation service errors, HYPE MAN says it can't answer right now.
   If no moderation key is set up, only the local checks run and a flag is saved with the turn.
8. Self-harm wording always gets the same crisis answer (988 call/text, 911, text HOME to 741741).
9. Data export is JSON, 5 a day, and leaves out other members' ids and reports filed about you.
10. New daily limits: 40 event sign-ups and 30 blocks.
11. Admins still see reported events in their feeds so they can review them.
12. Every moderation decision except Dismiss needs a note; for member actions the member sees it.

## DEV migrations (file -> applied version)

| File                                                | DEV version    |
| --------------------------------------------------- | -------------- |
| 20261207005500_safety_reports_moderation.sql        | 20261216034421 |
| 20261207005600_blocking_everywhere.sql              | 20261216034423 |
| 20261207005700_privacy_export_and_advisor_fixes.sql | 20261216034425 |
| 20261207005800_hype_man_report_privacy.sql          | 20261216040043 |

Applied with the Supabase MCP connector (the version is the apply time in UTC). Contents md5-verified
against the files. The migration history table was not edited. Edge Function `hype-man` deployed to DEV
as version 8 (verify_jwt on).

## DEV advisors (before -> after)

| Finding                                                      | Before | After                                                                                                                                                                               |
| ------------------------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security: extension_in_public                                | 1      | 0                                                                                                                                                                                   |
| Security: authenticated_security_definer_function_executable | 82     | 88 (6 new member RPCs that check roles inside: moderate_report, moderation_suspend_member, moderation_lift_suspension, moderation_suspensions, my_account_standing, export_my_data) |
| Performance: unindexed_foreign_keys                          | 5      | 0                                                                                                                                                                                   |
| Performance: multiple_permissive_policies                    | 12     | 0                                                                                                                                                                                   |
| Performance: unused_index                                    | 25     | 37 (new indexes, not used on DEV yet)                                                                                                                                               |

The only RPC open to signed-out users is still `check_signup_email`. Cron jobs checked healthy after the
pg_net move.

## Tests

- Database (local, `supabase/tests/run-local.sh`): 1428 checks pass, 61 of them in the new `safety_test.sql`.
- Jest: 481 / 481 (49 suites). `npm run verify` (typecheck, lint, prettier, jest) passes.
- DEV end-to-end (`scripts/e2e-dev-phase13.mjs`): 49 / 49, including live moderation refusing a harmful
  HYPE MAN question.
- Demo data used for screenshots (users `de140000-...`) was removed from DEV afterwards.

## Screenshots

`/workspace/screenshots-getactive/phase13/`, light and dark: 01 reports queue, 02 member and HYPE MAN
reply reports, 03 paused accounts, 04 moderation hub, 05 privacy & safety, 06 HYPE MAN crisis answer,
07 report event, 08 paused member profile, 09 event under review (host view).

## Blocked / not done (as of the DEV work)

- The `SUPABASE_ACCESS_TOKEN` was expired ("Invalid access token"), so Edge Function secrets could not be
  listed or set. HYPE MAN uses `HYPE_MAN_MODERATION_API_KEY`, then `HYPE_MAN_API_KEY` when the provider is
  OpenAI, then `YARD_MODERATION_API_KEY`. No secrets were changed.
- Nothing applied to PROD. PROD rollout needs Jalen's approval.

Both were resolved by the PROD rollout below (a new token was provided).

## PROD rollout (lqtbkuqvoiiljmnoixei)

Approval: Jalen, Dec 16, 2026, 12:30 AM ET, t71u: "I approve" (approving the 12 decisions and putting
Phase 13 on the real app). Main untouched, nothing merged.

### PROD migrations (file -> applied version)

| File                                                | PROD version   | DEV version    |
| --------------------------------------------------- | -------------- | -------------- |
| 20261207005500_safety_reports_moderation.sql        | 20261216053154 | 20261216034421 |
| 20261207005600_blocking_everywhere.sql              | 20261216053157 | 20261216034423 |
| 20261207005700_privacy_export_and_advisor_fixes.sql | 20261216053201 | 20261216034425 |
| 20261207005800_hype_man_report_privacy.sql          | 20261216053205 | 20261216040043 |

Applied in order with the Supabase MCP connector. Stored contents md5-match the files and the DEV
copies. The migration history table was not edited.

### Edge Function

`hype-man` deployed to PROD as version 3 (was version 2), verify_jwt on, one bundled `index.ts`. The
deployed source md5-matches DEV version 8 exactly.

### Moderation key (names only, no values read out)

| Secret                      | DEV                | PROD               |
| --------------------------- | ------------------ | ------------------ |
| HYPE_MAN_MODERATION_API_KEY | missing            | missing            |
| HYPE_MAN_API_KEY            | present            | present            |
| HYPE_MAN_PROVIDER           | present (= openai) | present (= openai) |
| YARD_MODERATION_API_KEY     | missing            | missing            |

So both projects moderate with `HYPE_MAN_API_KEY` (provider is OpenAI). No secrets were changed.

### PROD advisors (before -> after)

| Finding                                                      | Before | After                                             |
| ------------------------------------------------------------ | ------ | ------------------------------------------------- |
| Security: extension_in_public                                | 1      | 0                                                 |
| Security: authenticated_security_definer_function_executable | 82     | 88 (the same 6 intentional member RPCs as on DEV) |
| Performance: unindexed_foreign_keys                          | 5      | 0                                                 |
| Performance: multiple_permissive_policies                    | 12     | 0                                                 |
| Performance: unused_index                                    | 135    | 147 (new indexes, not used yet)                   |

### PROD smoke tests

- pg_net is in the `extensions` schema; `net.http_post` still resolves for the push dispatcher.
- All 8 cron jobs active. Every run after the migrations succeeded, including
  `get-active-push-dispatch` (0 failures).
- Signed-out users (anon) can execute only `check_signup_email`.
- hype-man PROD: no auth header -> 401 from the gateway; anon key + POST -> 401 "Sign in to use
  HYPE MAN."; anon key + GET -> 405 "Use POST". The function is up and enforces sign-in.
- PROD still has 0 users, 0 reports, 0 suspensions, 0 HYPE MAN messages. No test data was created.
