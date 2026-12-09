# Phase 9 progress log (THE YARD)

Branch `phase-9-the-yard` (from `phase-8-hype-man` f765f4e). Draft PR into `phase-8-hype-man`.
DEV only (vewkyqyamwawyxflxiln). Never PROD (lqtbkuqvoiiljmnoixei). Main untouched, nothing merged.

Spec: §21 (geofencing: Yard campus boundaries), §31 (marketplace manipulation), §33 (search),
§34–§41 (The Yard), §44 (security/moderation), §46 (university-specific Yard content), §54
(future Yard monetization only; nothing built), §17 (no direct messaging).

## Plan

1. Migration `3600` (`yard_notification_category`): enum value `yard` (own transaction).
2. Migration `3700` (`the_yard`): categories (item + service catalog, admins can add),
   listings (sell / trade / service exchange / free / auction), photos (private bucket
   `yard-photos`), offers (buy request, trade offer, giveaway claim, auction win), bids
   (server-validated, anti-sniping), safe meetup spots (admin, inside the campus boundary,
   arrival check with the Phase 5 GPS rules), text screening (normalised, slang/emoji/leet),
   reports (3-report auto-hide), review queue, restrictions (temporary/permanent, repeat
   offenders), pg_cron auction closing, notifications, audit, account deletion handling.
3. Edge Function `yard-submit`: rule screen (SQL) + OpenAI moderation (text + images) →
   publish / human review / reject. No key or provider failure → human review (never
   auto-publish without the image check).
4. DB tests `supabase/tests/yard_test.sql`.
5. App: Yard tab (browse, search, filters, sort), listing detail, create/edit, My Yard,
   offer/meetup screen, safe spots, moderation queue.
6. Jest, DEV e2e `scripts/e2e-dev-phase9.mjs`, docs/THE-YARD.md, screenshots, PR, CI, cleanup.

## Done

- Migrations `20261207003600_yard_notification_category.sql` and `20261207003700_the_yard.sql`
  applied to DEV with the MCP; history versions set to `20261207003600` / `20261207003700` on DEV.
  pg_cron job `get-active-yard-auctions` (every minute) is scheduled on DEV. Not on PROD.
  Security advisors: only the usual "authenticated can execute SECURITY DEFINER" notices for the
  new RPCs (same accepted pattern as every earlier RPC).
- `supabase/tests/yard_test.sql` (156 checks; all suites 896 locally), added to run-local.sh.
- `src/types/database.ts` regenerated from DEV (kept the hand-made optional
  `organization_contacts.university_id` insert field) plus Yard aliases.
- Migration `20261207003800_yard_auction_win_withdraw.sql` (an auction winner who withdraws ends
  the auction) applied to DEV, history version `20261207003800`.
- Edge Function `yard-submit` deployed on DEV (v2, `verify_jwt` on). The deployed bundle matches
  the repo (`index.ts` + `lib/moderation.ts`, including the classifier prompt fix). Secrets it
  reads, by name only: `YARD_MODERATION_API_KEY` + `YARD_MODERATION_MODEL` (optional own pair),
  otherwise `HYPE_MAN_PROVIDER` (must be `openai`), `HYPE_MAN_API_KEY`, `HYPE_MAN_MODEL`, plus
  the built-in `SUPABASE_URL`, `SUPABASE_ANON_KEY` / `SUPABASE_PUBLISHABLE_KEY` and
  `SUPABASE_SERVICE_ROLE_KEY`. On DEV only the HYPE MAN trio is set. With no usable key the
  function records `not_configured` and the listing is held for a University Admin (unit-tested
  in `yard-moderation.test.ts`).
- Edge function tests, app (browse, listing detail, create/edit, offers, bids, meetups, safe
  spots, review queue), search and notifications, DEV e2e (`scripts/e2e-dev-phase9.mjs`, 75
  checks incl. OpenAI-backed submit, alumni rule, geofenced meetups, auctions + pg_cron, reports,
  restrictions, search).
- `docs/THE-YARD.md` written (feature reference and product decisions).
- Local checks on the final code: typecheck, lint, prettier, Jest 335 tests (35 suites), DB 896
  checks.

## Finishing steps (2026-12-09, ~12:15–12:40 AM ET)

- Reused the previous worker's emulator (AVD `ga24p9`, console port 5566, adb server 5046) and
  the installed release APK (identical to the `50b83b7` build; the only later commit is docs).
  Emulator shut down afterwards.
- Screenshots added in `/workspace/screenshots-getactive/phase9/`:
  `11-listing-detail-for-sale-light`, `12-create-listing-form-light`,
  `13-admin-review-queue-light`, `14-yard-home-dark`, `15-listing-detail-dark`.
- DEV cleaned: the 6 DEMO screenshot users (and leftover e2e audit rows), 9 DEMO listings with
  their offers, bids, reports and strikes, 3 DEMO meetup spots, notifications and the audit log
  were removed. The 6 DEMO photos in `yard-photos` were deleted through the Storage API (5 as the
  sellers, 1 reserved-listing photo as the demo admin). The campus Yard boundary, which the e2e
  run had changed to 2,000 m, is back to the 1,500 m default.
  Reference data kept: 1 university, 37 interests, 30 permissions / 124 role permissions
  (including `yard.view`, `yard.list`, `yard.moderate`), 3 email rules, 1 org-limit row,
  Wilberforce nearby university, 36 Yard categories, 133 Yard screen terms.
- Local checks on `bec620a`: verify (typecheck, lint, prettier, Jest 335/335) and DB suites
  (898 checks: yard 158) pass. CI on `bec620a` is green.
- Draft PR #10 description completed. Nothing on PROD; nothing merged.
