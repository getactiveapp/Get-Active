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

## Jalen's answers on the 5 Phase 9 defaults (2026-12-09, ~7–8 AM ET)

1. Faculty and Staff can use The Yard: yes. 2. Alumni see only listings from school people but can
   post: yes. 3. 3 strikes in 30 days pauses Yard access for 7 days: yes ("we dont want non legal
   activities being sold, promoted, or advertised"). 4. Winner backs out: the auction goes back up and
   everyone who bid gets another chance (so **no** "no second-chance offer"). 5. Admins are not in the
   transaction: **the seller** drops the meetup pin, it must be on campus, and you can't go off campus
   to complete a transaction. **Final approval for going live on PROD is still pending.**

## Follow-up changes (migration `3900`, commits `8f0ebaf`, `1d55dac`, and the finish-up commit)

- **Auction reopen (4):** when the winner withdraws or cancels, the listing goes back to `active`
  as a fresh **24-hour** auction (`private.yard_auction_reopen_hours()`), starting again at the
  opening bid. Old bids are archived in `private.yard_past_bids` and cleared. Earlier bidders and
  the seller get a "Back on auction" notification. The member who backed out is barred from that
  auction (`private.yard_auction_barred`), gets no invite and no strike. If the seller declines the
  winner, the auction still ends.
- **Seller meetup pins (5):** the seller drops a pin (map, address search, coordinates, or an
  optional suggested spot) when accepting. `yard_respond_offer` rejects pins outside
  `universities.yard_boundary_m`. Admin suggested spots are optional quick picks and must also be on
  campus. `yard_arrive` checks the campus boundary first (`off_campus`), then the pin radius.
- **Screening (3):** the database screen has 342 terms (about 210 added): drugs, alcohol (to
  minors), weapons, fake IDs, stolen goods, gambling, sexual services, cheating services, scams and
  coded/slang versions. The yard-submit classifier prompt names every banned category.
- **Meetup map:** OpenStreetMap tiles are requested with a `User-Agent` that identifies the app
  (OSM blocks anonymous library agents), and the starting zoom fits the whole campus boundary in
  the map box.
- **Migration `20261207004000_yard_offer_notification_copy.sql`:** the seller's new-offer
  notification said "Accept it and pick a safe meetup spot and time."; it now says "Accept it and
  drop a meetup pin on campus with a time." Applied to DEV; the MCP recorded it as version
  `20261209132541`. Not on PROD.
- DEV `yard-submit` is **v3** (deployed 7:24 AM ET); its files are identical to the repo, so no
  redeploy was needed. Migration `3900` is on DEV (history version `20261207003900`).
- The e2e part-2 cleanup check now counts only `E2E %` listings, so DEMO screenshot data doesn't
  fail it.

## Finish-up checks (2026-12-09, ~8–9 AM ET)

- Local: typecheck, lint, prettier pass; Jest 348/348 (36 suites); DB suites 927 checks (yard 187).
- DEV e2e: part 1 71/71; part 2 14/15, the only failure being the cleanup count that included the
  DEMO listings (fixed afterwards, see above). All behaviour checks passed, including the reopen,
  the bidder notifications, the bar on the winner who backed out, off-campus pins and off-campus
  check-ins.
- Screenshots in `/workspace/screenshots-getactive/phase9/v2/`:
  `01-yard-home-red-banner-light`, `02-seller-drop-a-pin-meetup-light`,
  `03-seller-pin-off-campus-rejected-light`, `04-check-in-off-campus-rejected-light`,
  `05-auction-back-on-auction-light`, `06-auction-back-on-auction-dark`.
  The check-in shot used a second AVD, `ga25gms` (API 25, Google APIs image, console port 5570),
  because the API 24 `ga24p9` image has no Google Play services and expo-location fails there
  ("LocationServices.API is not available"). The emulator's GPS could not be moved from its default
  (California), so the check-in shows the off-campus rejection, not an on-campus arrival. Both
  emulators were shut down afterwards.
- DEV cleaned back to reference data: 0 users, 0 listings, 0 offers, 0 bids, 0 spots, 0
  notifications, 0 audit rows, 0 storage objects. 5 DEMO photos were deleted through the Storage
  API (the reserved textbook photo as the demo admin). The campus Yard boundary is 1,500 m.
  Reference data: 1 university, 37 interests, 30 permissions, 36 Yard categories, 342 screen terms.

## PROD (lqtbkuqvoiiljmnoixei), applied 2026-12-09 ~8:50–8:52 AM ET

Authorized by Jalen's approval card t46s383 ("Yes, I approve Phase 9"), Dec 9 2026, 8:49 AM ET.

- Before: PROD migration history ended at `20261209032505` (hype_man, Phase 8).
- Applied the 5 Phase 9 migrations in order with the Supabase MCP `apply_migration`, each with the
  exact repo file contents. All succeeded. The MCP records the run time as the version, so the
  PROD versions differ from the file names (same as Phases 5–8). The history table was not edited.

| Repo file                                   | PROD version   | md5 of stored SQL = repo file    |
| ------------------------------------------- | -------------- | -------------------------------- |
| 20261207003600_yard_notification_category   | 20261209135047 | c522b2ae8964ec9a3f0d54a56aca369b |
| 20261207003700_the_yard                     | 20261209135052 | fd806f078ed7bcd9dea5cc879fd174c8 |
| 20261207003800_yard_auction_win_withdraw    | 20261209135056 | e987a3c3b68e6f8cf53384fb08b17f00 |
| 20261207003900_yard_pins_reopen_screening   | 20261209135059 | e3a404d006d8349e59a5298df2a78c68 |
| 20261207004000_yard_offer_notification_copy | 20261209135102 | 69a58aed276dc28de996f947218d99b3 |

- Edge Function `yard-submit` deployed to PROD as **version 1** (`verify_jwt` on). DEV v3 was
  deployed as the two source files `index.ts` + `lib/moderation.ts` (not an esbuild bundle; only 2
  files, under the MCP's 4-file limit), so PROD got the same two repo files. PROD `ezbr_sha256`
  `ca820ad07c…` = DEV v3 `ezbr_sha256`.
- PROD Edge Function secrets, checked by name only: `HYPE_MAN_PROVIDER`, `HYPE_MAN_MODEL`,
  `HYPE_MAN_API_KEY` are present (plus the built-in `SUPABASE_*`). No `YARD_MODERATION_*` pair, so
  the classifier uses the HYPE MAN key and model, as on DEV.
- pg_cron: `get-active-yard-auctions` (`* * * * *`, `select private.yard_close_auctions()`, active)
  exists on PROD; its first runs (8:51 and 8:52 AM ET) succeeded.
- Reference data, PROD = DEV: 36 Yard categories, 342 screen terms; permissions `yard.view`,
  `yard.list`, `yard.moderate` (30 permissions total); 15 Yard role permissions (30 / 124 total):
  `yard.view` + `yard.list` for student, active_member, faculty, staff, alumni, active_alum and
  university_admin; `yard.moderate` for university_admin only. Campus Yard boundary 1,500 m.
- Storage: private bucket `yard-photos` (5 MB, jpeg/png/webp) exists, 3 Yard storage policies.
- No `anon` execute on any Yard function.
- Schema fingerprints PROD vs DEV (columns, constraints, indexes, policies, RLS, functions,
  triggers, anon/authenticated grants, enums, cron jobs) are identical.
- Security advisors: 56 warnings, all `authenticated_security_definer_function_executable`
  (was 34). The 22 new ones are the Yard RPCs (`yard_browse`, `yard_listing`, `yard_make_offer`,
  `yard_place_bid`, `yard_respond_offer`, `yard_arrive`, `yard_moderate_listing`, …), the same
  intended pattern as earlier member/admin entry points; each checks auth/permission itself.
  DEV shows the same 56.
- Performance advisors: 3 INFO unindexed foreign keys and 9 WARN multiple permissive policies,
  all on pre-Yard tables (organizations, profiles, universities, …); 117 INFO unused indexes
  (expected on an empty database). Nothing Yard-specific.
- Smoke test on PROD: `yard-submit` with no Authorization header → 401
  `UNAUTHORIZED_NO_AUTH_HEADER`; bogus bearer → 401 `UNAUTHORIZED_INVALID_JWT_FORMAT`.
- PROD after: 0 auth users, 0 profiles, 0 Yard listings, 0 storage objects, 1 university.
  No test data was created on PROD.

## Follow-up: sellers add their own photos (Jalen, 2026-12-09 9:13 AM ET)

"make sure that on the yard feature, the seller can add their own pictures of the product or
service so it can be credible to the buyer"

- Before: the listing form's "Add photo" opened the photo library only.
- Now: two buttons, **Take photo** (camera) and **Choose from library**, both through
  `pickPhoto(source, [4, 3])`. A denied camera permission shows "Camera access is off for Get
  Active. Turn it on in Settings, or choose a photo from your library."; another camera failure
  says "We couldn’t open the camera. You can choose a photo from your library instead."
- Hints: items "Use your own photos of the actual item."; services "Optional. Add your own real
  photos of your work. Buyers trust real photos." Services label now reads "· optional".
- `app.config.ts`: the expo-image-picker camera and photo-library permission strings now mention
  Yard listings as well as the profile picture.
- Limit stays 4 photos. Client-only: no migration, no Edge Function change, so PROD's backend
  needs nothing. The permission-string change takes effect in the next native build.
- Tests: `src/__tests__/yard-listing-photos.test.tsx`.
- Emulator (ga25gms, API 25 Google APIs, port 5570, release APK with the new JS bundle):
  `/workspace/screenshots-getactive/phase9/v3/01-create-listing-photo-source-item-light.png`
  (Take photo / Choose from library, item hint),
  `02-camera-permission-denied-message-light.png` (Android camera prompt denied → clear message),
  `03-create-listing-service-photos-hint-light.png` (services hint). One temporary verified demo
  student was created on DEV to sign in and deleted afterwards; DEV is back to 0 users, 0 listings,
  0 storage objects. The emulator was shut down.

## CI fix: expo-doctor react-native patch (2026-12-09 ~10:40 AM ET)

- Cause: Expo SDK 58's dependency check started expecting react-native 0.88.2; the repo had
  0.88.1. CI job "Typecheck, lint, test, export" failed at `npx expo-doctor` on 9bc38a1
  (run 48324247923) and on phase-10-admin.
- Fix: `npx expo install --fix` result (react-native 0.88.2 in package.json + lockfile,
  nothing else in package.json changed) committed to `phase-9-the-yard`. No check was disabled,
  skipped or excluded.
- Local: `npx expo-doctor` 20/20, `npm run verify` green (37 suites, 352 tests), iOS and Android
  `expo export` succeed.
