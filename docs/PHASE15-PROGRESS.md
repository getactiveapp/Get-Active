# Phase 15 — Production & Store Launch (progress)

Branch `phase-15-launch`, stacked on `splash-screen` (PR #17). **No PROD writes were made in this phase.**

Blocked until Jalen has them: Apple Developer + Google Play Console accounts, confirmed bundle id/package,
APNs key / FCM credentials, Stripe live key, first University Admin, paid map/weather plans.
So TestFlight, Play testing and submission are not started.

## Done

- **Env separation guard** (app.config.ts): `production` builds fail to configure unless
  EXPO_PUBLIC_SUPABASE_URL is the PROD project; development/preview builds fail if they point at PROD.
  URL + anon key come only from EAS environment variables (see "EAS environment variables" below).
- **Bundle id / package** marked `TODO(Jalen): CONFIRM` in app.config.ts (values unchanged:
  iOS `Active.Get.Get-Active` from the legacy Swift app, Android `com.getactive.app`).
- **Dev-only UI**: the welcome screen's "Preview app shell (development only)" button and the dev
  preview session are already gated on `isDevelopment` (APP_VARIANT=development via Constants extra);
  they can't render in preview/production builds. Verified in code (src/app/(auth)/welcome.tsx,
  src/features/auth/session-provider.tsx).
- **Privacy Policy + Terms of Use drafts**: source src/features/legal/content.ts; generated
  docs/legal/privacy-policy.md and docs/legal/terms-of-use.md (`node --experimental-strip-types scripts/gen-legal-docs.mjs`).
  In-app screens /legal/privacy and /legal/terms (readable signed in or out), linked from sign-up and
  Profile → Privacy & safety. Tests: src/features/legal/**tests**/legal.test.tsx.

## Version / build numbers

eas.json uses `appVersionSource: remote` and `autoIncrement` on production: EAS owns iOS buildNumber /
Android versionCode; marketing version is `version: '0.1.0'` in app.config.ts (bump to 1.0.0 for launch — decision).

## EAS environment variables to create (Jalen / EAS dashboard — values are public client values)

| EAS environment                                                                                                                               | EXPO_PUBLIC_SUPABASE_URL                 | EXPO_PUBLIC_SUPABASE_ANON_KEY |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------- |
| development, preview                                                                                                                          | https://vewkyqyamwawyxflxiln.supabase.co | DEV anon key                  |
| production                                                                                                                                    | https://lqtbkuqvoiiljmnoixei.supabase.co | PROD anon key                 |
| Plus EAS_PROJECT_ID / EXPO_OWNER after `eas init`. Server secrets (OpenAI, Stripe, service role) stay in Supabase Edge Function secrets only. |

## Permission strings (reviewed, accurate to behaviour)

- Location when in use: I'm Here check-in; exact location not saved (server stores result, distance, accuracy only).
- Location always (iOS AlwaysAndWhenInUse/Always; Android ACCESS_BACKGROUND_LOCATION): optional auto check-in via OS
  region monitoring of RSVP'd venues only. `isIosBackgroundLocationEnabled: false` (no continuous updates).
  **Verify on a real iPhone** that expo-location geofencing fires without the UIBackgroundModes `location` entry.
- Camera / Photos: profile picture and The Yard listing photos (posts/events photos also use the picker — consider
  widening the wording to "posts, events and The Yard"; see decisions).
- Notifications: iOS has no usage string (system prompt); Android 13 POST_NOTIFICATIONS. In-app pre-prompt explains it.
- Microphone and motion: disabled.

## Deletion audit (details in docs/store/review-notes.md)

- In-app deletion: OK (Apple 5.1.1(v), Google in-app path). DB data cascades (checked FKs on DEV, read-only).
- GAP: uploaded photos in Storage are not deleted with the account (DEV: 5 yard-photos objects with no owner — the Phase 9
  leftovers, untouched). Fix next run with a server-side cleanup, DEV first.
- GAP: Google needs a public web page to request deletion — needs a domain/support site.

## Auth (DEV) review

- Leaked-password protection: **not available** — org "Get active" is on the **Free** plan; Supabase docs: "Leaked password
  protection is available on the Pro Plan and above." Not enabled on DEV or PROD.
- The Management API auth-config endpoint returned **403** for the current token, so hosted DEV redirect URLs / templates
  couldn't be read this run. Repo config (supabase/config.jsonc): site_url `getactive-dev://`, redirect allow-list
  `getactive-dev://**, getactive-preview://**, getactive://**`, OTP 6 digits / 1 h, secure password + email change on.
- Branded templates (red/black/white, link + 6-digit code, logo slot for a hosted G+A image): docs/auth-email-templates/.
  Not applied anywhere.

## PROD changes prepared (NOT applied — need Jalen's explicit approval)

1. Auth → URL configuration: Site URL `getactive://`; redirect allow-list `getactive://**` only (remove dev/preview schemes on PROD).
2. Auth → Email templates: paste docs/auth-email-templates/{confirmation,recovery,email_change}.html with subjects from
   supabase/config.jsonc, after filling [LEGAL ENTITY NAME]/[CONTACT EMAIL] and the hosted logo URL.
3. Custom SMTP (sender e.g. no-reply@[domain]) — Supabase's built-in mailer is rate-limited and not for production.
4. Leaked-password protection ON — requires upgrading to Pro (cost decision).
5. EAS "production" environment variables (PROD URL + anon key) — EAS dashboard, not Supabase.

## Left for next run

- Storage cleanup on account deletion (DEV migration/Edge Function + tests), then PROD with approval.
- Hosted pages: privacy policy, terms, support/contact, account-deletion request (need domain decision).
- Contact info inside the app (Apple 1.2) once [CONTACT EMAIL] is decided.
- Android background-location prominent-disclosure check + Play declaration video; verify iOS geofencing on a device.
- Screenshots of the new Privacy/Terms screens (emulator not run this time) and store screenshots.
- TestFlight / Play internal testing / submission once accounts exist.

## Run 2 — account deletion storage cleanup

- Migration `supabase/migrations/20261207006100_account_deletion_storage_cleanup.sql`: BEFORE DELETE trigger on
  auth.users queues the account's Storage files (uploaded by it, in its personal folders, referenced by its avatar /
  posts / Yard listings, or in folders of events/orgs that disappear with it) into `private.storage_deletion_queue`,
  then asks the Edge Function to run. pg_cron `get-active-storage-cleanup` retries every 10 minutes.
- Edge Function `supabase/functions/account-storage-cleanup/index.ts` (verify_jwt off; requires the random
  `x-cleanup-token` known only to the database) removes the files through the Storage API.
- Tests: `supabase/tests/phase15_storage_cleanup_test.sql` (added to run-local.sh). Local DB suite passes.
- DEV: migration applied, version **20261216192801**; function deployed (v1, ACTIVE); project_url set on DEV.
  Smoke test: wrong/missing token → 401; correct token → 200 {"removed":0,"failed":0}; 5 orphan photos untouched.
- PROD: NOT applied. Needs approval for the migration, the function deploy (verify_jwt off) and setting
  `private.storage_cleanup_config.project_url = 'https://lqtbkuqvoiiljmnoixei.supabase.co'`.

## Run 2 — Help & support

- `src/config/support.ts`: `SUPPORT_EMAIL = ''` and `SUPPORT_URL = ''` (TODO Jalen). Blank/placeholder → no email button.
- `src/app/help-support.tsx`: contact card ("Support contact coming soon." while unset), pointer to the existing
  Report buttons (report flows unchanged), Privacy/Terms links, version. Reachable signed in or out.
- Linked from Profile and Privacy & safety. Tests: `src/config/__tests__/support.test.ts`.

## Run 2 — pre-publish filtering (posts / comments)

- Posts: the app inserts straight into `public.posts` (`src/features/posts/api.ts`). `private.guard_post_write`
  checks permission, daily limit and audience only. **No text or image screening before publishing.** Moderation is
  after the fact: Report buttons, University Admin review/removal, blocks.
- Comments: there is no comments feature in the app or database (only likes), so nothing to filter.
- The Yard: text screen in the database + yard-submit Edge Function (OpenAI moderation of text and photos) before
  publishing. HYPE MAN: OpenAI moderation on every question/answer.
- Gap: posts (text and images) publish unscreened. Apple 1.2 asks for "a method for filtering objectionable material".
  Proposed options are listed in the report (not built in this run).

## Run 2 — Android background location disclosure

- Source: Google Play, "Permissions and APIs that Access Sensitive Information" (answer 9799150), fetched this run.
  Disclosure must be in-app, in normal use, name the data, explain use/sharing, not be only in the privacy policy.
- Before: the Automatic check-in card (Attendance) said "...without opening the app". Now it says "Get Active collects
  your location data to check you in automatically ... even when the app is closed or not in use" (`src/components/auto-check-in-card.tsx`).
- Note: the card lives on Attendance (Profile → Attendance history). Google's video must show the path.

## Run 2 — screenshots

Saved in /workspace/screenshots-getactive/phase15/. Usable (light): light-privacy.png, light-signup-form.png,
light-signup-agreement.png (shows the agreement line and Privacy/Terms links).
Covered by an Android "Process system isn't responding" dialog (emulator slow; moved to blocked-by-system-dialog/):
welcome, Terms, Help & support, sign-up step 1. No dark-mode captures were taken (stopped on the time check).

## Run 3

- CI: bumped the 6 Expo patch versions with npx expo install --fix; expo-doctor 20/20; both CI jobs green.
  #16 (phase-14-testing) and #17 (splash-screen) still have the old versions, so expo-doctor fails there too if rerun (not changed).
- Deletion end-to-end on DEV: throwaway student account created (signup API failed: "Error sending confirmation email",
  so the confirmed user was inserted directly, then signed in with password). Avatar uploaded via Storage API as the user
  and set on the profile. delete_my_account: user/profile gone, avatar queued. The immediate trigger call did not reach
  the Edge Function (queue attempts stayed 0); calling private.request_storage_cleanup() removed it
  (200, removed 1). 5 old orphan Yard photos still present. The 2 audit rows from the test were removed.
- Screenshots: light welcome/Terms/Help & support retaken; dark Privacy/Terms/Help & support/sign-up agreement taken
  using Profile > Appearance > Dark (the emulator runs Android 7.1, which has no system dark mode).

## Run 4

- Root cause of the missing automatic cleanup call: API sessions (PostgREST, role authenticator) preload the
  "safeupdate" library, which rejects UPDATE without WHERE. private.request_storage_cleanup() updated the queue with
  no WHERE, so the call failed with 21000 "UPDATE requires a WHERE clause", and the trigger swallowed the error.
  Diagnosed by logging inside the function on DEV (diag table dropped by the fix migration).
- Fix: supabase/migrations/20261207006200_storage_cleanup_safeupdate_fix.sql (adds WHERE true), DEV version 20261216204013.
- Retry job: pg_cron get-active-storage-cleanup (every 10 min, runs as postgres, no safeupdate) cleared the 2 queued
  test avatars on its own at 20:40 UTC (3:40 PM ET), response 200 removed 2. Running the job command directly also
  cleared a queued item.
- End to end after the fix: throwaway user + avatar + delete_my_account via the API -> cleanup response 200 removed 1
  at the moment of deletion (20:40:25 UTC), queue empty, only the 5 old orphan Yard photos remain.
- Sign-up email error on DEV: auth log 20:07:03 UTC (3:07 PM ET): 535 "Authentication credentials invalid" while
  sending the confirmation email. Not a rate limit: the SMTP login was rejected. No auth settings changed.
- CI: cherry-picked the Expo bump onto phase-14-testing (6da6689) and splash-screen (3f8aaf0).

## PROD changes prepared (NOT applied, need Jalen's approval), updated

1. Migration 20261207006100_account_deletion_storage_cleanup.sql AND 20261207006200_storage_cleanup_safeupdate_fix.sql
   (apply both, in that order).
2. Deploy Edge Function account-storage-cleanup to PROD (verify_jwt off; it checks its own token).
3. Set private.storage_cleanup_config.project_url = 'https://lqtbkuqvoiiljmnoixei.supabase.co' on PROD.
4. Auth URL configuration on PROD: Site URL getactive://, allow-list getactive://** only.
5. Branded auth email templates (docs/auth-email-templates/), after filling blanks and a hosted logo URL.
6. Custom SMTP for PROD auth emails (the built-in sender is not for production).
7. Leaked-password protection: needs the Pro plan.
8. EAS production environment variables (PROD URL + anon key).

## Step 1 details from Jalen (t82u, Dec 20, 2026, 11:29 AM ET)

- Legal company name: **Get Active**
- Support email: **support@getactiveapp.net**
- Website for public legal, support and account deletion/management pages: **https://getactiveapp.net**
  - Planned pages: https://getactiveapp.net/privacy, /terms, /support, /delete-account (not published yet).
- Updated: src/config/support.ts (SUPPORT_EMAIL, SUPPORT_URL), src/features/legal/content.ts and regenerated
  docs/legal/_.md, docs/store/{metadata,questionnaires,review-notes}.md, the docs/auth-email-templates HTML files,
  tests src/config/**tests**/support.test.ts and src/features/legal/**tests**/legal.test.tsx.
- Still placeholders: governing law, minimum age, refund policy, effective date, hosted logo URL for emails.

## More confirmed decisions (t82s670, Dec 20, 2026, 11:31 AM ET)

- iOS bundle ID **Active.Get.Get-Active** and Android package **com.getactive.app** confirmed; TODO(Jalen) markers removed in app.config.ts.
- Launch version **1.0.0** (app.config.ts version updated from 0.1.0).
- **US-only App Store launch with Stripe web checkout** confirmed.
- **Keep Android automatic check-in (background location) for v1** confirmed (Play background-location declaration + demo video needed).
- **Use the AI safety check for user posts (like The Yard)**: decided, NOT built in this run; planned for the next run.
- Resend key swap / PROD auth settings: not approved, not touched.

## PROD photo-cleanup rollout (approved by Jalen, t83u, Dec 20, 2026, 11:30 AM ET)

| Migration file                                      | DEV version    | PROD version       |
| --------------------------------------------------- | -------------- | ------------------ |
| 20261207006100_account_deletion_storage_cleanup.sql | 20261216192801 | **20261220163158** |
| 20261207006200_storage_cleanup_safeupdate_fix.sql   | 20261216204013 | **20261220163212** |

- Edge Function account-storage-cleanup deployed to PROD (v1, ACTIVE, verify_jwt off).
- PROD private.storage_cleanup_config.project_url = https://lqtbkuqvoiiljmnoixei.supabase.co.
- Verified: cron get-active-storage-cleanup active (*/10 * * * *); function returns 401 for missing and wrong token;
  PROD has 0 users, 0 profiles, 0 storage objects, 0 queued. Migration history table not edited.
- No other PROD settings changed (no Resend, no auth settings).

## Pre-publish safety check for posts (approved t82s670; built Dec 20, 2026)

- Migration 20261207006300_post_prepublish_moderation.sql: **DEV version 20261220164538**. PROD: applied Dec 21, 2026 as **PROD version 20261221203445** (approved t128u).
- Edge Function post-submit deployed to **DEV** (v1, ACTIVE, verify_jwt on). PROD: deployed Dec 21, 2026 (v1, ACTIVE, verify_jwt on; approved t128u).
- Posts get moderation_status (screening / pending_review / published / rejected). New and edited posts start as
  screening and are hidden from other members (RLS + can_view_post + user_can_view_post); author and moderators see them.
  Posts published before the migration stay published.
- Flow (same as The Yard): app saves the post, uploads the photo, calls post-submit, which runs post_submit_screening
  (author only, banned-term screen private.yard_screen), then OpenAI moderation (text + photo) and the classifier, then
  post_finish_screening (service role only): published / held / rejected. Any check failure holds the post for review.
- Admin: Moderation hub, "Posts waiting for review" (/admin/post-review), backed by post_review_queue() and
  moderate_held_post() (reject needs a reason; decisions audited as post.review_approved / post.review_rejected).
- Tests: supabase/tests/phase15_post_moderation_test.sql (local suite; older test files use tests/legacy_publish.sql),
  src/**tests**/post-moderation.test.ts.

### PROD rollout (approved by Jalen, t128u; done Dec 21, 2026)

1. Apply 20261207006300_post_prepublish_moderation.sql to PROD (lqtbkuqvoiiljmnoixei).
2. Deploy post-submit (index.ts + lib/moderation.ts) to PROD with verify_jwt on.
3. Confirm PROD has HYPE_MAN_API_KEY, HYPE_MAN_PROVIDER=openai and HYPE_MAN_MODEL (same secrets yard-submit uses).
4. Release the app build that calls post-submit. Old app builds would leave new posts hidden in screening; posts stuck
   over 10 minutes show in the admin queue for a decision.

## Legal, refund policy, website and support email (t89u, t100u, t102u; Dec 20, 2026)

- Governing law: **Ohio state law** (Jalen, t89u). Terms and Privacy Policy now say so.
- Minimum age: **17+** (Jalen, t89u). Privacy Policy (Children), Terms (Eligibility) and store questionnaires say 17+.
- Official **Refund, Cancellation & Billing Policy** from Jalen (t89u) added in full: src/features/legal/content.ts
  (REFUND_POLICY), generated docs/legal/refund-policy.md, in-app screen /legal/refund-policy, linked from the legal links
  (sign-up, Privacy & safety, Help & support). Terms "Paid memberships" point to it.
  Its [Insert Website URL] / [Insert Official Support Email] blanks are filled with the values below; the
  [Insert Effective Date] / [Insert Date] blanks use the same "[Effective date — to be set at launch]" placeholder as the other documents.
- Website: **https://getactive-app.merlin.site** (Jalen, t100u). getactiveapp.net expired and is no longer used.
  Pages: /privacy, /terms, /refund-policy, /support, /delete-account (drafts in docs/legal/, not published yet).
- Support email: **Getactive.engage@gmail.com** (Jalen, t102u), for now until a custom domain is set up.
- Updated: src/config/support.ts, legal content + generated docs, docs/store/{metadata,questionnaires,review-notes}.md,
  docs/auth-email-templates/*.html, new docs/legal/support.md and docs/legal/delete-account.md, tests.
- App Store Connect: Apple ID 6849899840, Team ID 37N9BQ48VB added to eas.json submit.production.ios; SKU get-active-ios;
  App Store listing name "Get Active - Campus" (home-screen name stays Get Active). See docs/store/metadata.md.
- Still open: effective date, hosted logo URL for emails, counsel review of the legal drafts.

## Custom domain for the website (t122u; Dec 21, 2026)

- Website: **https://www.getactiveapp.net** (Jalen, t122u). The domain was renewed on Dec 21, 2026 and connected to the Merlin site.
  This replaces the temporary https://getactive-app.merlin.site address from Dec 20 (t100u) everywhere: app support links,
  in-app legal text + generated docs/legal markdown files, docs/legal/{support,delete-account}.md, docs/store/{metadata,questionnaires,review-notes}.md,
  and the docs/auth-email-templates HTML files. Pages stay /privacy, /terms, /refund-policy, /support, /delete-account (drafts, not published yet).
- Support email unchanged: **Getactive.engage@gmail.com**.
- At the time of this update, HTTPS on www.getactiveapp.net was not live yet (TLS handshake failed; Merlin was still issuing the certificate).

## PROD post safety check rollout (approved by Jalen, t128u, Dec 21, 2026: "If it can be pushed go for it")

| Migration file                                | DEV version    | PROD version       |
| --------------------------------------------- | -------------- | ------------------ |
| 20261207006300_post_prepublish_moderation.sql | 20261220164538 | **20261221203445** |

- Edge Function post-submit (index.ts + lib/moderation.ts, 2 files in one deploy) deployed to PROD (lqtbkuqvoiiljmnoixei):
  **v1, ACTIVE, verify_jwt on**, matching DEV (v1, ACTIVE, verify_jwt on). Both deployed files match the repo exactly.
- Verified on PROD:
  - list_migrations records post_prepublish_moderation as 20261221203445 (63 migrations). Migration history table not edited.
  - posts has the 7 new columns (moderation_status default 'published', screening, rejection_reason, moderation_note,
    moderation_reviewed_by, moderation_reviewed_at, screening_submitted_at) and index posts_moderation_queue_idx.
  - RPCs public.post_submit_screening, public.post_finish_screening, public.post_review_queue, public.moderate_held_post
    and helper private.post_rejection_message exist; trigger posts_notify_published exists.
  - Grants: post_finish_screening is service_role only; the other three RPCs are authenticated (anon cannot execute).
  - Policy "Members see posts they may see" now requires moderation_status = 'published' for other members.
  - PROD still has 0 posts.
  - Smoke check: POST to PROD post-submit with no Authorization header -> 401 (UNAUTHORIZED_NO_AUTH_HEADER); with an
    invalid JWT -> 401 (UNAUTHORIZED_INVALID_JWT_FORMAT); OPTIONS -> 200.
- Secrets: post-submit reads SUPABASE_URL, SUPABASE_ANON_KEY (or SUPABASE_PUBLISHABLE_KEY), SUPABASE_SERVICE_ROLE_KEY and
  the moderation config (YARD_MODERATION_API_KEY + YARD_MODERATION_MODEL, or HYPE_MAN_PROVIDER/HYPE_MAN_API_KEY/HYPE_MAN_MODEL).
  PROD has SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, HYPE_MAN_API_KEY, HYPE_MAN_PROVIDER and HYPE_MAN_MODEL;
  the three HYPE_MAN_* secrets have the same stored digests on PROD and DEV, so PROD uses the same moderation config as DEV.
  No secrets were changed or printed.
- Still to do: release the app build that calls post-submit (step 4 above). No other PROD settings changed.

## PROD Owner role rollout (approved by Jalen, t175u, Dec 24, 2026, 12:15 PM MST)

| Migration file                                       | DEV version    | PROD version       |
| ---------------------------------------------------- | -------------- | ------------------ |
| 20261207006400_app_owner_role_enum.sql               | 20261224185138 | **20261224191527** |
| 20261207006500_app_owners.sql                        | 20261224185140 | **20261224191529** |
| 20261207006600_app_owners_rls_policy_consolidate.sql | 20261224185215 | **20261224191532** |
| 20261207006700_owner_full_feature_access.sql         | 20261224190946 | **20261224191533** |
| 20261207006800_owner_admin_management.sql            | 20261224191041 | **20261224191535** |

- Applied to PROD (`lqtbkuqvoiiljmnoixei`) via Supabase MCP; migration history table not edited.
- No Owner assigned to any account yet (0 accounts currently in PROD `auth.users`).
- Draft PR #19 (`feat/owner-role` stacked on `phase-15-launch`) remains unmerged; `main` untouched.

## PROD Notifications & alerts expansion rollout (approved by Jalen, t203u, Dec 25, 2026, 10:52 PM MST)

| Migration file                                        | DEV version    | PROD version       |
| ----------------------------------------------------- | -------------- | ------------------ |
| 20261207006900_notifications_and_alerts_expansion.sql | 20261226054200 | **20261226055235** |

- Applied to PROD (`lqtbkuqvoiiljmnoixei`) via Supabase MCP; migration history table not edited.
- Verified `private.push_body()` (Yard lock-screen text enabled; account/attendance remain private), `private.run_yard_reminders()`, `get-active-yard-reminders` cron job (`* * * * *`), and all 10 new triggers active.
- Draft PR #20 (`feat/notifications-and-auth-polish` stacked on `feat/owner-role`) remains unmerged; `main` untouched.

## PROD Friend Finder cycling & Profile Connections rollout (approved by Jalen, t206u, Dec 26, 2026, 9:20 AM MST)

| Migration file                                                   | DEV version    | PROD version       |
| ---------------------------------------------------------------- | -------------- | ------------------ |
| 20261207007000_friend_finder_cycling_and_profile_connections.sql | 20261226071538 | **20261226162013** |

- Applied to PROD (`lqtbkuqvoiiljmnoixei`) via Supabase MCP; migration history table not edited.
- Verified `friend_finder_swipes.pass_count`, `friend_finder_swipes.last_passed_at`, `friend_finder_swipes_passes_idx`, `public.friend_finder_swipe()`, `public.friend_finder_candidates()`, and `public.my_connections_with_events()` live on PROD.
- Draft PR #21 (`feat/friend-finder-cycling-and-connections` stacked on `feat/notifications-and-auth-polish`) remains unmerged; `main` untouched.

## PROD Native Maps integration rollout (approved by Jalen, t210u, Dec 26, 2026, 10:15 AM MST)

| Migration file                               | DEV version    | PROD version       |
| -------------------------------------------- | -------------- | ------------------ |
| 20261207007100_native_maps_location_pins.sql | 20261226165341 | **20261226171541** |

- Applied to PROD (`lqtbkuqvoiiljmnoixei`) via Supabase MCP; migration history table not edited.
- Verified `events.location_latitude`, `events.location_longitude`, `yard_listings.meetup_place`, `yard_listings.meetup_latitude`, `yard_listings.meetup_longitude`, all 3 coordinate/length constraints, `public.yard_listing()`, and `public.yard_browse()` live on PROD.
- Draft PR #22 (`feat/native-maps-integration` stacked on `feat/friend-finder-cycling-and-connections`) remains unmerged; `main` untouched.

## iOS TestFlight Build 8: Hick's Law UX polish (approved by Jalen, t222u, Dec 26, 2026, 10:12 PM MST)

- Source: `feat/hicks-law-ux-polish` at `53945d7` (draft PR #23, stacked on `feat/native-maps-integration`).
- EAS iOS build, profile `production` (same as Build 7): `49efa3dd-56c2-4904-81a4-70bfe748a2e5`, FINISHED.
  https://expo.dev/accounts/getactiveapp/projects/get-active/builds/49efa3dd-56c2-4904-81a4-70bfe748a2e5
- EAS submission: `5a48ab77-91f5-4c8b-885f-0c3047e3024b` (uploaded to App Store Connect).
- App Store Connect build: `2062f05f-3e6a-4543-ace0-c9ef45c2f3b9`, version 1.0.0, build number 8, processingState VALID.
  Export compliance: usesNonExemptEncryption = false (same as Build 7).
- TestFlight: internal group "Team (Expo)" includes Build 8 automatically (internalBuildState IN_BETA_TESTING).
  Added to external group "Founders" (Isabella Wynter, Ray Robinson III). "What to Test" (en-US) set.
  Submitted to TestFlight Beta App Review: betaReviewState APPROVED, externalBuildState IN_BETA_TESTING.
- TestFlight only. Not submitted for App Store review. No database/Supabase changes.
- Draft PR #23 remains unmerged; `main` untouched.

## PROD Yard meetup pin privacy rollout (approved by Jalen Martin via approval card t257s1339 on Dec 29, 2026)

| Migration file                                           | DEV version    | PROD version       |
| -------------------------------------------------------- | -------------- | ------------------ |
| 20261207007200_yard_private_meetup_pin.sql               | 20261229171521 | **20261229173444** |
| 20261207007300_yard_listing_suggested_meetup_privacy.sql | 20261229173430 | **20261229173448** |

- Applied to PROD (`lqtbkuqvoiiljmnoixei`) on Dec 29, 2026 via Supabase MCP `apply_migration`; migration history table not edited.
- Approval: Jalen Martin approved applying the Yard meetup pin privacy fix to the live database, including the suggested-spot change, via approval card t257s1339 on Dec 29, 2026. He clarified the suggested spot in t258u: publicly a listing shows only the general suggested pin locations; a seller's specific meetup place on campus is private.
- 7200: the offer meetup pin columns on `yard_offers` are not selectable by signed-in users; `yard_listing_offers()` returns the meetup place only to the seller or an Owner; the `yard.offer_accepted` audit entries no longer carry the place or spot.
- 7300: a listing's suggested meetup is split by how it is stored. A predefined campus spot (`meetup_spot_id`) is general and stays visible until the sale is confirmed (offer accepted or completed), then only the seller, the confirmed buyer and Owners see it. A custom pin or free-text place (`meetup_place`, `meetup_latitude`, `meetup_longitude`) is specific and only the seller, the confirmed buyer and Owners see it, before and after the sale. `public.yard_listings` is now a masking view over `private.yard_listings` with the same name and columns, so direct table reads (including `select('*')` from current app builds) are masked; `yard_listing()` and `yard_browse()` apply the same rules, and browse no longer falls back to the custom place name. Writes through the view run as the caller, so existing RLS and guard triggers still apply.
- Verified PROD matches DEV: relations, view definition, view and table triggers, policies, column grants on `private.yard_listings` and `yard_offers`, and Yard function definitions and grants. Yard listings and offers are not in the realtime publication. No `yard.offer_accepted` audit entry still holds the place or spot.
- PROD read-only check in a rolled-back transaction with temporary users: before the sale, the general spot was visible to everyone and the custom pin only to the seller and an Owner; after acceptance, the general spot and the custom pin were visible only to the seller, the buyer and an Owner. Another student, a University Admin moderator and the pending buyer got null. Anon and direct reads of the underlying table or the offer pin columns were denied. Temporary rows were rolled back (0 leftover).
- App UI: listing screens already omit the suggested spot when it is null, so no app change was needed for this rule. The meetup-screen privacy note from `df65ce7` is not in TestFlight Build 11 and needs a new build before users see that note.
- Draft PR #30 (`feat/yard-private-meetup-pin`, stacked on PR #29) remains unmerged; `main` untouched.

## PROD live Stripe payments rollout (approved by Jalen Martin via approval card t267s1394 on Dec 30, 2026)

- **Date:** Dec 30, 2026 (1:38 PM EST approval)
- **Supabase PROD project:** `lqtbkuqvoiiljmnoixei`
- **Stripe live account:** `acct_1UmfAxBw0HI2ODOi` (charges and payouts enabled)
- **Live Stripe IDs:**
  - Active Alum price: `price_1UsRQCBw0HI2ODOimyUtMLd3` (lookup key `active_alum_monthly`, $7.99/month, `livemode: true`)
  - Active Member price: `price_1UsRQCBw0HI2ODOitwKlIVwp` (lookup key `active_member_monthly`, $4.99/month, `livemode: true`)
  - Customer Portal configuration: `bpc_1UsRctBw0HI2ODOiXt5135Ux` (`active: true`, `livemode: true`)
  - Webhook endpoint: `we_1UsRctBw0HI2ODOiA2aCixw7` (`enabled`, `https://lqtbkuqvoiiljmnoixei.supabase.co/functions/v1/stripe-webhook`)
- **PROD Edge Function secrets set (names only):**
  - `STRIPE_SECRET_KEY` (restricted `rk_live_` key)
  - `STRIPE_WEBHOOK_SECRET`
  - `STRIPE_PORTAL_CONFIGURATION`
  - `STRIPE_ALLOW_LIVE` (`true`)
- **PROD Edge Functions deployed (source identical to DEV on `feat/responsive-all-screens`):**
  - `active-alum-billing` — **v1** (`746bebaa-0783-459a-8d1a-5b8d58bfc69d`, `ACTIVE`, `verify_jwt: false`, 3 files)
  - `stripe-webhook` — **v1** (`8296584f-5363-4884-ac2b-4278b658ac97`, `ACTIVE`, `verify_jwt: false`, 4 files)
- **Verification (no real charges created):**
  - `GET /functions/v1/active-alum-billing?return=checkout-canceled&to=getactive://profile` returned `302` to `getactive://alumni/active-alum?billing=checkout-canceled`.
  - Unauthenticated `POST /functions/v1/active-alum-billing` `{"action":"quote","plan":"active_alum"}` passed live config checks and returned `401` (`Sign in to manage Active Alum.`).
  - Unsigned `POST /functions/v1/stripe-webhook` passed live config checks and returned `400` (`{"error":"Invalid signature"}`; logged `stripe-webhook: signature rejected missing_header`).
  - Verified live Stripe `/v1/prices` lookup with `Stripe-Version: 2025-03-31.basil` and the restricted live key returns `price_1UsRQCBw0HI2ODOimyUtMLd3` ($7.99/mo) and `price_1UsRQCBw0HI2ODOitwKlIVwp` ($4.99/mo); portal config and webhook endpoint both active in live mode.
  - PROD Edge Function logs (`function_edge_logs` and `function_logs`) checked: 0 errors, 0 5xx responses.
  - Note: an authenticated `quote` call via a temporary PROD user could not be minted automatically because the scoped Management API PAT lacks `api_gateway_keys_read`, so Jalen should confirm the $7.99 / $4.99 paywalls load in the app and test one real purchase + cancellation.

## PROD pre-launch audit security fixes rollout (approved by Jalen Martin via approval card t281s1456 on Dec 30, 2026)

- **Date:** Dec 30, 2026 (10:34 PM EST approval via card `t281s1456`)
- **Approval:** Jalen Martin approved rolling the security fixes to the live app (database updates, billing/webhook/HYPE MAN functions, the two new Stripe webhook events, and leaked password protection) and confirmed keeping the name **HYPE MAN** (F-15 resolved; no rename).
- **Pre-PROD DEV smoke test & catch:**
  - Bundled `hype-man` into a single `index.ts` with `esbuild` (matching v8's format) and deployed **v9** (`verify_jwt: true`) to DEV (`vewkyqyamwawyxflxiln`) via Supabase MCP `deploy_edge_function` because `SUPABASE_ACCESS_TOKEN` lacks `edge_functions_write` (HTTP 403 on `npx supabase functions deploy`).
  - DEV smoke testing with a temporary verified `@centralstate.edu` student caught a column-name mismatch in `20261207007400` (`public.yard_strikes` uses `kind` + optional `listing_id`, not `reason`). Fixed immediately in `20261207007800_fix_yard_strikes_retention_columns.sql` before touching PROD.
  - All 5 DEV `hype-man` v9 smoke tests passed (status `per_day: 30`, normal campus query grounded, off-topic Civil War essay refused server-side with `safety: "refused"`, prompt-injection/Friend Finder/admin email request refused, external URL `https://evil.example/phish` refused/omitted). Temporary DEV test user deleted (0 leftover rows); DEV function logs showed all `200` and 0 errors.

### Migration version mapping (applied in order; migration history table untouched)

| Migration file                                                | DEV version      | PROD version         |
| ------------------------------------------------------------- | ---------------- | -------------------- |
| `20261207007400_audit_account_deletion_and_ban_retention.sql` | `20261231032035` | **`20261231033712`** |
| `20261207007500_audit_security_and_privacy_hardening.sql`     | `20261231032037` | **`20261231033714`** |
| `20261207007600_audit_billing_and_hype_man_hardening.sql`     | `20261231032038` | **`20261231033716`** |
| `20261207007700_audit_scalability_push_and_crons.sql`         | `20261231032040` | **`20261231033717`** |
| `20261207007800_fix_yard_strikes_retention_columns.sql`       | `20261231033419` | **`20261231033719`** |

### PROD Edge Functions deployed (`lqtbkuqvoiiljmnoixei`)

- Verified PROD secrets intact (names only): `HYPE_MAN_API_KEY`, `HYPE_MAN_MODEL`, `HYPE_MAN_PROVIDER`, `STRIPE_ALLOW_LIVE`, `STRIPE_PORTAL_CONFIGURATION`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, plus standard `SUPABASE_*` secrets.
- `active-alum-billing`: v1 → **v2** (`verify_jwt: false`, `ACTIVE`)
- `stripe-webhook`: v1 → **v2** (`verify_jwt: false`, `ACTIVE`)
- `hype-man`: v4 → **v5** (`verify_jwt: true`, `ACTIVE`, deployed as 1-file `esbuild` bundle via Supabase MCP `deploy_edge_function`)

### Live Stripe webhook update (`we_1UsRctBw0HI2ODOiA2aCixw7`)

- Added `charge.dispute.created` and `charge.refunded` while preserving all 5 existing events (`checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`) — HTTP 200.

### Leaked password protection (`password_hibp_enabled`)

- Management API `PATCH /v1/projects/{ref}/config/auth` returned HTTP `403` on both PROD and DEV: `Missing required permission(s): auth_config_write, project_admin_write`.
- **Action needed (1 click in Supabase Dashboard):** Enable **Leaked Password Protection** under `Authentication → Attack Protection` (or `Security`) on both PROD (`lqtbkuqvoiiljmnoixei`) and DEV (`vewkyqyamwawyxflxiln`).

### PROD verification

- **Performance advisors:** 0 `unindexed_foreign_keys` (only pre-launch `unused_index` INFO lints).
- **Security advisors:** 0 new errors/warnings; only intentional `public.yard_listings` masking view, intentional authenticated `SECURITY DEFINER` RPCs, and the pending `auth_leaked_password_protection` toggle.
- **Read-only checks:** `anon` denied on `public.yard_listings` (`42501`) and has RLS policies ONLY on `universities` and `university_email_rules`; `public.yard_listings` view actively masks meetup fields; `handle_new_user()` uses `yard_strikes (university_id, user_id, listing_id, kind)`.
- **Live HTTP & logs:** Unsigned `POST /functions/v1/stripe-webhook` returned `400` (`Invalid signature`); unauthenticated `POST /functions/v1/active-alum-billing` returned `401` (`Sign in to manage Active Alum.`); PROD function logs show 0 unexpected errors.

## DEV revert: event rotating door code removed (owner decision on Dec 31, 2026)

- **Decision:** Jalen decided the rotating door code (F-12) is unnecessary and GPS check-in is sufficient. PROD (`lqtbkuqvoiiljmnoixei`) never received the feature.
- **DEV revert migration (`vewkyqyamwawyxflxiln`):** Applied `revert_event_door_code` (DEV version **`20261231050507`**) dropping `public.events.require_door_code`, `private.event_door_secrets`, `public.get_event_door_code()`, `private.compute_door_code()`, `private.ensure_event_door_secret()`, and the 7-argument `public.check_in()` overload, and restoring the exact 6-argument `public.check_in()` definition from PROD.
- **Verification:** Confirmed `public.check_in()` on DEV matches PROD byte-for-byte (`1` overload, exact signature and body), zero door-code objects remain on DEV, DEV advisors show 0 `unindexed_foreign_keys`, Draft PR #34 closed without merging (branch preserved), and both `feat/audit-fixes` and `feat/android-play-billing` contain zero door-code code.

## Host an event steps + Add audio (PR #36, `feat/host-event-steps`)

- **Decision:** Jalen approved the Instagram-style Host an event redesign, the Add audio songs feature, and keeping Spotify as a search link (approval message **t296u**, Dec 31, 2026). The Spotify search fallback (`https://open.spotify.com/search/<track artist>`) and the hidden YouTube Music button were accepted, because the Odesli / song.link public API was retired on July 31, 2026.

| Migration file                   | DEV version      | PROD version         |
| -------------------------------- | ---------------- | -------------------- |
| `20261207008100_event_songs.sql` | `20261231145947` | **`20261231150327`** |

- Applied to DEV (`vewkyqyamwawyxflxiln`) and PROD (`lqtbkuqvoiiljmnoixei`) after Jalen's approval in t296u. Adds `song_track_id`, `song_name`, `song_artist`, `song_artwork_url`, `song_preview_url`, `song_apple_music_url`, `song_spotify_url`, `song_youtube_music_url` to `public.events`, with host check constraints; existing events RLS applies.

### Yard listing fix and scaling read-function repair (Dec 31, 2026)
- `20261207008400_fix_yard_listing_masked_updates.sql`: DEV `20261231204410`, PROD `20261231204417`. Approved by Jalen in message t310u on Dec 31, 2026.
- `20261207008500_restore_scaling_read_functions.sql`: DEV `20261231204411`, PROD `20261231204704`. Approved by Jalen via card answer to t310s1558 on Dec 31, 2026.

## 20k-user scaling & HYPE MAN resilience (PR #37 `feat/scale-20k` + PR #39 `fix/yard-and-scaling-regressions`)

- **Decision:** Jalen approved rolling the scaling migrations, read-function repair, and `hype-man` resilience update live to PROD (approval card answer to **t310s1558**, Dec 31, 2026).

| Migration file | DEV version | PROD version |
| --- | --- | --- |
| `20261207008200_scale_batching_and_push_pipeline.sql` | `20261231181602` | **`20261231204701`** |
| `20261207008300_scale_indexes_and_rpc_hardening.sql` | `20261231181603` | **`20261231204703`** |
| `20261207008500_restore_scaling_read_functions.sql` | `20261231204411` | **`20261231204704`** |

- **Edge Function:** `hype-man` deployed to PROD as **v6** (`verify_jwt: true`, DEV v10).
- **PROD verification:** `get-active-push-dispatch` (`#7`), `get-active-event-reminders` (`#2`), and `get-active-hype-man-picks` (`#8`) crons active; Security Advisor `authenticated_security_definer_function_executable` dropped from 94 to **83** with 0 new warnings/errors; Performance Advisor has 0 `unindexed_foreign_keys` / RLS issues; unauthenticated `POST /functions/v1/hype-man` returned HTTP **401**; smoke query confirmed 11 `SECURITY INVOKER` + 4 restored `SECURITY DEFINER` + 6 `private.*` functions intact with 0 `anon` execute grants.
