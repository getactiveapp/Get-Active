# Active Alum: paid membership with Stripe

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

- `e7?` see git log. Migration + SQL tests, functions + Jest, app + types + setup script committed and pushed.
- Stripe objects created and DEV secrets set with `scripts/stripe-setup.mjs` (4:12 PM ET).
- Functions deployed to DEV (billing v3, webhook v2).
