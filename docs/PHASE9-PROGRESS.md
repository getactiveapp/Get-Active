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
