# Paid memberships with Stripe: Active Alum ($7.99) and Active Member ($4.99)

Branch `active-alum-stripe` (from `phase-12-notifications` 32de64e), worktree `/workspace/Get-Active-stripe`.
Draft PR #14 (https://github.com/getactiveapp/Get-Active/pull/14) into `phase-12-notifications`. DEV only
(vewkyqyamwawyxflxiln), Stripe **test mode** only. Never PROD (lqtbkuqvoiiljmnoixei) until Jalen approves.
Main untouched, nothing merged. Started 2026-12-14 4:03 PM ET after Jalen chose Stripe (t57u, t60u: "Okay
yeah ill go with stripe") and sent a test key.

Spec: §52 STRIPE PREMIUM SUBSCRIPTIONS, §53 STRIPE SECURITY, §14 Active Alum, Phase 11 decisions 2 and 3
(docs/PHASE11-PROGRESS.md).

## What was built (plain language)

- **Become an Active Alum.** Verified Alumni see the price on the Active Alum screen and a "Become an
  Active Alum" button. It opens Stripe's own checkout page in the phone's browser (an outside web
  checkout, not Apple / Google in-app purchase). Get Active never sees or stores card details.
- **Coming back.** After paying, Stripe sends the browser back into the app. The screen shows
  "Confirming your payment…" and re-checks for up to 30 seconds while Stripe tells our backend. The
  screen also re-checks whenever the app comes back to the front.
- **Manage membership.** Members open Stripe's Customer Portal to cancel (stays on until the end of the
  paid period), turn renewal back on, update their card and see receipts / invoices.
- **Every state is shown:** active (renews automatically, next payment date), canceled at period end
  ("won't renew", stays on until the date), past due (payment didn't go through, update the card),
  ended (join again), and complimentary memberships from a University Admin (unchanged).
- **Backend decides.** Active Alum still follows `alumni_memberships` only. A Stripe subscription is a
  membership row with source `stripe`, written only by the signed Stripe webhook. The app and members can't
  write it, and admins still can't end a paid membership.

## How it works

| Piece                                                              | What it does                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supabase/migrations/20261207005300_active_alum_stripe.sql`        | `alumni_memberships.cancel_at_period_end` / `current_period_end`; private `stripe_customers` (member -> Stripe customer), `stripe_events` (idempotency, 90 days), `billing_session_requests` (10 links / member / hour); service-role RPCs `billing_prepare_session`, `billing_save_customer`, `stripe_apply_subscription`, `stripe_record_event`; `delete_my_account` guard |
| `supabase/functions/active-alum-billing`                           | POST `quote` / `checkout` / `portal` with the member's JWT; creates the Stripe customer server-side, refuses a second subscription, creates the Checkout Session (subscription mode) or the portal session; GET bounce page 302s back into the app (allow-listed app links only)                                                                                             |
| `supabase/functions/stripe-webhook`                                | Verifies `Stripe-Signature` (HMAC-SHA256, 5-minute window), reads the subscription back from Stripe, applies it once per event id                                                                                                                                                                                                                                            |
| `src/features/alumni/billing.ts`, `src/app/alumni/active-alum.tsx` | Price, checkout / portal links (only `https://checkout.stripe.com` / `https://billing.stripe.com` are opened), membership states, confirm polling                                                                                                                                                                                                                            |
| `scripts/stripe-setup.mjs`                                         | Creates / finds the Stripe product, price, portal configuration and webhook endpoint and stores the function secrets (values never printed)                                                                                                                                                                                                                                  |

Stripe status -> membership: active / trialing -> `active`; past_due / unpaid / paused -> `past_due` (not
Active Alum); canceled / incomplete_expired -> `canceled`; a first payment that never went through
(`incomplete`) creates nothing. `ends_at` = period end when canceling, otherwise period end + 3 days (so a late
renewal webhook never flips the account; the hourly expiry job ends memberships whose renewal never came).

Webhook events: `checkout.session.completed`, `customer.subscription.created` / `updated` / `deleted`,
`invoice.payment_failed`. Only subscriptions marked `ga_plan=active_alum` count (other future plans can share the Stripe
account). Events from the other mode (live vs test) are ignored. Errors return 500 so Stripe retries.

## DEV (vewkyqyamwawyxflxiln)

Migration applied with the MCP (2026-12-14 4:11 PM ET). The MCP stamps the run time (UTC) as the version; the
history table was not edited.

| Repo file                         | DEV version    |
| --------------------------------- | -------------- |
| 20261207005300_active_alum_stripe | 20261214211152 |

Edge Functions (both `verify_jwt = false`: Stripe can't send a Supabase JWT and the browser bounce is a plain
GET; every POST checks the member's JWT itself and the webhook checks Stripe's signature):

- `active-alum-billing` (3 files)
- `stripe-webhook` (4 files)

Function secrets on DEV: `STRIPE_SECRET_KEY` (test key), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION`.
Optional: `STRIPE_ACTIVE_ALUM_LOOKUP_KEY` (default `active_alum_monthly`), `STRIPE_ALLOW_LIVE=true` (required before a
live key is accepted).

## Stripe test mode objects (account "Get active sandbox")

| Object               | ID                                                                            |
| -------------------- | ----------------------------------------------------------------------------- |
| Product              | prod_VoJAt13yvKrVAW (Active Alum, metadata ga_plan)                           |
| Price (PLACEHOLDER)  | price_1UmgXmJKYPHRv8zYCBXd6btz, $4.99 / month, lookup key active_alum_monthly |
| Portal configuration | bpc_1UmgXmJKYPHRv8zY0uFEWw0N                                                  |
| Webhook endpoint     | we_1UmgXnJKYPHRv8zY2msKFaxa -> DEV stripe-webhook                             |

**Changing the price:** create a new price on the product with `lookup_key=active_alum_monthly` and
`transfer_lookup_key=true` (Stripe dashboard or API). New checkouts use it at once (the function caches the price
for 5 minutes). Existing members keep their price until moved.

## Tests

- `supabase/tests/stripe_test.sql` (49 checks, in `run-local.sh`): RBAC for every RPC, who may check out,
  customer mapping, idempotent events, every status, notices, audit, expiry job + late renewal, canceled never
  comes back, rate limit, deletion guard, complimentary grants still work.
- Jest: `stripe-webhook.test.ts` (signature: good, secret roll, tampered, wrong secret, replay both ways,
  malformed; event shapes; idempotency; ignored types / plans / mode; retry on outage; client),
  `active-alum-billing.test.ts` (return links, bounce allow-list, price), `features/alumni/__tests__/billing.test.ts`,
  `active-alum-stripe-screen.test.tsx` (11 screen tests: every state, checkout / portal links, refusal, non-Stripe
  link blocked, unverified, return states).
- DEV e2e `scripts/e2e-dev-stripe.mjs` (+ `.sql` setup / teardown): real Stripe test-mode objects and real webhook
  deliveries to DEV.

## Decisions (for Jalen)

1. **Price is a placeholder: $4.99 / month.** You haven't picked a price. It's clearly labeled in Stripe and
   easy to change (see "Changing the price"). Monthly only for now; annual can be added as a second price.
2. **Checkout happens in the phone's browser on Stripe's page** (outside web checkout under the US link-out
   rules), not Apple / Google in-app purchase. Get Active never sees card numbers.
3. **Only verified Alumni can buy.** Students, Faculty, Staff and admins can't. Unverified alumni must be
   verified by a University Admin first. Someone who already has Active Alum (paid or complimentary) can't buy
   a second one.
4. **A failed payment pauses Active Alum right away** (Phase 11 decision 3: past due doesn't count). The member
   is told to update their card in Manage membership; when Stripe's retry or the new card goes through, Active
   Alum comes back automatically. Stripe's own retry schedule decides when an unpaid subscription is finally
   canceled.
5. **Canceling keeps Active Alum until the end of the paid period**, then it ends. Members can turn renewal
   back on before then. No partial refunds from the app; refunds are done in the Stripe dashboard.
6. **Renewals get a 3-day grace** in our records so a slow renewal message from Stripe never switches someone
   off by mistake.
7. **Admins still can't end a paid membership** in the app (unchanged). Complimentary grants work exactly as
   before.
8. **Deleting an account while a paid membership would still renew is blocked** with a plain message: cancel
   in Manage membership first. This makes sure no one is charged after deleting their account.
9. **At most 10 checkout / portal links per member per hour** (abuse protection).
10. **Stripe collects only what it needs:** no address fields beyond what the card needs; customers can't edit
    their name / email in the portal (it comes from Get Active).

## Going live (not done)

- Live Stripe account activation (business details, bank account), then live keys.
- Run `STRIPE_ALLOW_LIVE=true STRIPE_SECRET_KEY=sk_live_... node scripts/stripe-setup.mjs lqtbkuqvoiiljmnoixei`
  (creates the live product / price / portal / webhook for PROD and stores secrets), with Jalen's approval.
- Apply 5300 to PROD and deploy both functions there, with Jalen's approval.
- Set `STRIPE_ALLOW_LIVE=true` as a PROD function secret (the functions refuse live keys otherwise).
- App stores: confirm Apple's current US rules for external purchase links (entitlement / disclosure
  requirements) and Google Play's external offers / user choice billing rules for digital memberships before
  submitting. Outside the US, in-app purchase may still be required.
- Real price (decision 1), Stripe receipts / branding (logo, colors) in Stripe settings, and Stripe Tax if
  needed.

## Progress log

- 3:33 PM ET `33d775c`: migration 5300 + `stripe_test.sql` (49 checks). 4:05 PM ET `5e26e0f`: Edge
  Functions `active-alum-billing` + `stripe-webhook` + Jest tests. 4:13 PM ET `5e4cae3`: app UI, DEV types,
  Stripe setup script, tests.
- Stripe test-mode objects created and DEV secrets set with `scripts/stripe-setup.mjs` (4:12 PM ET).
- Functions deployed to DEV (billing v3, webhook v2).
- 4:30 PM ET `aa1f091`: DEV e2e `scripts/e2e-dev-stripe.mjs` **44/44** against real Stripe test mode and
  real webhook deliveries to DEV (sign-up, cancel at period end, resume, cancel now, declined renewal ->
  past due, recovery, signature checks). The e2e canceled its subscriptions and deleted its 2 test
  customers.
- 4:48-5:05 PM ET screenshots (release build on emulator `ga25gms`, port 5570; DEMO `de130000-*` sample
  alumni "Taylor Brooks" on DEV, removed afterwards; Stripe test mode). In
  `/workspace/screenshots-getactive/stripe/`:
  - `01-active-alum-before-buying-light.png`: price $4.99 / month, TEST MODE label, Become an Active Alum.
  - `02-stripe-test-checkout-page.png`: the Stripe test Checkout page for that session ("Subscribe to
    Active Alum", $4.99 per month, Sandbox badge). Captured in desktop Chrome on the box, not on the
    emulator: the emulator's Chrome 55 can't run Stripe's current checkout script (`Object.fromEntries`
    is missing), so the page showed "Something went wrong" there. Real phones have current browsers.
  - `03-active-alum-active-manage-light.png`: paid membership, renews automatically, next payment date,
    Manage membership.
  - `04-active-alum-canceled-at-period-end-light.png`: ENDS SOON, "Canceled · won't renew", stays on
    until the period end.
  - `05-active-alum-active-manage-dark.png`: active state in dark mode.
  - `06-active-alum-past-due-light.png`: PAST DUE, update your payment method.
  - `07-active-alum-past-due-dark.png`: past due in dark mode.
    The subscription was created in Stripe test mode with the test card `pm_card_visa` the same way
    Checkout does (as in the e2e); cancel-at-period-end and past due (declined renewal card
    `pm_card_chargeCustomerFail`) were set through the Stripe API, and the DEV rows were updated by
    Stripe's real webhooks.
- Cleanup (5:06 PM ET): emulator shut down. Stripe test mode: demo subscription
  `sub_1UmhEnJKYPHRv8zY0Qm01HoI` canceled and demo customer `cus_VoJkQQbLKZsIhO` deleted; 0 non-canceled
  subscriptions, 0 open Checkout Sessions. Kept: product `prod_VoJAt13yvKrVAW`, price
  `price_1UmgXmJKYPHRv8zYCBXd6btz`, webhook `we_1UmgXnJKYPHRv8zY2msKFaxa`, portal
  `bpc_1UmgXmJKYPHRv8zY0uFEWw0N`. Two Stripe sandbox default customers named "Test connected account"
  (`cus_VoHnaGbf4dqVZz`, `cus_VoHn23OJ2i3thL`, created 2:47 PM ET, no Get Active metadata) were left alone.
- DEV cleaned back to reference data. Before cleanup: 1 DEMO screenshot user, 1 Stripe customer mapping,
  1 billing request, 5 Stripe events, 1 membership, 5 notifications, activity days, 10 audit rows. After:
  0 auth users, identities, sessions, profiles, alumni profiles, memberships, Stripe customers / events /
  billing requests, notifications, audit rows, activity days, events, posts, university admins,
  permission grants, announcements, push tokens, push outbox, organizations, Yard listings, reports,
  storage objects.
- Reference data kept: 1 university, 37 interests, 31 permissions / 125 role permissions, 3 email rules,
  1 nearby university, 36 Yard categories, 342 Yard screen terms, org officer limit 5.
- PROD untouched. Nothing merged. Not live until Jalen approves.

---

# Update 2026-12-14 (evening): Active Alum $7.99 and paid Active Member for students

Jalen (t63u, 2026-12-14): "Make the price for active alumns 7.99 and if students want to become active
members its 4.99 if they are approved and after that i approve". DEV and Stripe test mode only.

## Prices (Stripe test mode, "Get active sandbox")

| Object                             | ID                             | Notes                                                               |
| ---------------------------------- | ------------------------------ | ------------------------------------------------------------------- |
| Active Alum product                | prod_VoJAt13yvKrVAW            | unchanged                                                           |
| Active Alum price, $7.99 / month   | price_1UmjyWJKYPHRv8zYb2Ir5AOI | lookup key `active_alum_monthly` (moved with `transfer_lookup_key`) |
| Active Alum old price, $4.99       | price_1UmgXmJKYPHRv8zYCBXd6btz | archived, lookup key removed                                        |
| Active Member product              | prod_VoMhcLyRBO21qJ            | new, metadata `ga_plan=active_member`                               |
| Active Member price, $4.99 / month | price_1UmjyXJKYPHRv8zYZ8X9XPVl | lookup key `active_member_monthly`                                  |
| Portal configuration               | bpc_1UmgXmJKYPHRv8zY0uFEWw0N   | unchanged, shared by both plans                                     |
| Webhook endpoint                   | we_1UmgXnJKYPHRv8zY2msKFaxa    | unchanged, shared by both plans                                     |

`scripts/stripe-setup.mjs` now handles both plans. It is idempotent: if the price behind a lookup key already
has the right amount it does nothing; if the amount differs it creates a new price, moves the lookup key to it
and archives the old price. Re-running it on DEV reported both prices existing, with no changes.
Decision 1 above (placeholder $4.99 for Active Alum) is replaced by Jalen's $7.99.

## What changed for students

- **Approval still comes first.** The Phase 6 flow (`review_active_member_application`) is unchanged: a
  University Admin approves the application, the student becomes an `active_member` account and their
  organization is created. Approval alone no longer turns on creator tools.
- **Subscribe after approval.** An approved student opens Active Member status and sees "Subscribe to
  activate" with $4.99 / month and a "Subscribe to Active Member" button that opens Stripe Checkout in the
  browser. Students who aren't approved can't check out (refused by the billing function and by
  `billing_prepare_session`).
- **Creator permissions need BOTH approval and an active paid subscription.** `account_type = active_member`
  stays as the approval marker. `private.user_roles` gives the `active_member` role only when a current
  `active_member_memberships` row exists; otherwise the approved student keeps the `student` role. All RLS
  policies and RPCs go through these roles, so the rule is enforced in the backend, and `my_permissions()`
  makes the app hide creator buttons.
- **Same billing rules as Active Alum:** past due pauses creator tools right away, canceling keeps them until
  the end of the paid period, a 3-day renewal grace, an hourly expiry job (`get-active-active-member-memberships`,
  `9 * * * *`), no second membership while one is live or past due, at most 10 checkout / portal links per member
  per hour, a signature-verified and idempotent webhook, and account deletion blocked while either plan is set to
  renew. No card data is stored.
- **When a subscription ends, the approval stays.** The student goes back to "subscribe again" and can pay
  again any time. Their events, posts and organization stay up.
- **Existing approved Active Members on DEV** (approved before this change, so unpaid) keep their approval and
  organization but lose creator tools until they subscribe; they see "Subscribe to activate". PROD has 0 users.
  No free grandfathering was added.

## Backend

| Repo file                           | DEV version (MCP stamp, UTC)                    |
| ----------------------------------- | ----------------------------------------------- |
| 20261207005300_active_alum_stripe   | 20261214211152                                  |
| 20261207005400_active_member_stripe | 20261215010120 (applied 2026-12-14 ~8:01 PM ET) |

The migration history table was not edited.

- New table `public.active_member_memberships` (RLS on; members can read only their own row; only the webhook's
  service role writes it).
- `private.is_approved_active_member`, `private.has_current_active_member_membership`, replaced
  `private.user_roles`, membership guard and notification triggers, `private.expire_active_member_memberships`.
- `public.my_active_member_status()` for the app.
- New overloads `billing_prepare_session(uuid, text, text)` and `stripe_apply_subscription(..., p_plan text)`.
  The 5300 signatures stay and behave as Active Alum, so older app builds keep working.
- `delete_my_account` blocks deletion while an Active Alum or Active Member subscription is set to renew.
- The approval notice now says "Subscribe to Active Member to turn on your creator tools."
- Edge Functions on DEV: `active-alum-billing` accepts an optional `plan` (default `active_alum`) and
  `stripe-webhook` picks the plan from the subscription's `ga_plan` metadata (falling back to the price's
  metadata) and passes `p_plan`. Deployed earlier this session (billing v6, 3 files; webhook v5, 4 files).
- App: `src/app/active-member.tsx` shows approved-but-unpaid, active, canceled at period end, past due and
  ended states; `src/features/active-member/billing.ts` is new.

## Tests (this update)

- `supabase/tests/active_member_stripe_test.sql`: 58 checks, added to `run-local.sh`. Full local DB run:
  1367 checks, all passed. Existing tests that simulated Active Members now also give them a paid membership;
  `rls_test.sql` checks that approved-but-unpaid has no creator permissions and gets them after paying.
- Jest: 457 passed in 47 suites, including the new `active-member-stripe-screen.test.tsx` (8 tests).
- DEV e2e `scripts/e2e-dev-stripe.mjs` against real Stripe test mode: **92/92** (both plans, approval gate,
  checkout refused before approval, RLS refusing posts while unpaid, permissions turning on and off, cancel at
  period end, past due and recovery, webhook signature rejection, Active Alum at $7.99). It deleted its 4 test
  customers.
- typecheck, lint and prettier: pass.

## PROD deployment (2026-12-14, 8:57 PM ET): migrations only

- Jalen approved this work and Phase 12: message t64u, "I approve those 8 notification decisions and i
  approve this and phase 12 and how can i send you the stripe key", Dec 14 2026 8:56 PM ET.
- Applied to PROD (lqtbkuqvoiiljmnoixei) with the MCP `apply_migration`, after Phase 12 (5000-5200), in
  order, using the exact SQL from the repo files (md5 of each stored statement matches the repo file) and
  the same names. Both succeeded. The MCP stamps the run time as the version; the history table was not
  edited:

  | Repo file                           | PROD version   | DEV version    |
  | ----------------------------------- | -------------- | -------------- |
  | 20261207005300_active_alum_stripe   | 20261215015746 | 20261214211152 |
  | 20261207005400_active_member_stripe | 20261215015750 | 20261215010120 |

  (The PROD versions are UTC: 01:57 UTC Dec 15 = 8:57 PM ET Dec 14.)

- **Not done on PROD, waiting for the Stripe live key and live account activation:** the
  `active-alum-billing` and `stripe-webhook` Edge Functions are not deployed (PROD has only `hype-man`
  and `yard-submit`), no Stripe secrets are set, and `scripts/stripe-setup.mjs` was not run against PROD.
- pg_cron: `get-active-active-member-memberships` (`9 * * * *`,
  `select private.expire_active_member_memberships()`) is active, next to `get-active-alumni-memberships`.
- Smoke check: `public.active_member_memberships` has RLS enabled (own-row and admin SELECT policies) and
  `anon` has no access; `private.stripe_customers`, `private.stripe_events` and
  `private.billing_session_requests` are reachable only by `postgres`. `billing_prepare_session`,
  `billing_save_customer`, `stripe_apply_subscription` and `stripe_record_event` exist and are not
  executable by `anon` or `authenticated` (service role only). Function definitions and grants match DEV.
- **App behavior while the billing function is missing on PROD:** calling
  `/functions/v1/active-alum-billing` on PROD returns 404 `{"code":"NOT_FOUND"}`. In the app the price card
  on the Active Alum and Active Member screens then shows the error state "We couldn't load the ... price."
  with "Try again", and the Subscribe button stays disabled, so nothing crashes. This is a handled error,
  but not a dedicated "Payments aren't available yet" message. The "Manage membership" / "Manage
  subscription" buttons would show "Edge Function returned a non-2xx status code", because the 404 body has
  no `error` field; those buttons only appear for members with a paid Stripe membership, and PROD has 0
  users and no memberships, so nobody can reach them today. No code was changed for this. Before a build
  with these screens is pointed at PROD, either deploy the functions (after live setup) or add a clear
  unavailable state.
- Advisors after all five migrations: see the PROD deployment section of `docs/PHASE12-PROGRESS.md`.
- PROD after: 0 auth users, 0 profiles. No test data was created on PROD. PR #14 is still a draft.
  Nothing merged. Main untouched.
