# Google Play Billing Setup Checklist (Android Subscriptions)

This checklist covers everything needed in Google Play Console, Google Cloud, and Supabase before Android subscriptions can be tested end-to-end and launched on Google Play.

> **Important:** iOS keeps its existing Stripe external checkout unchanged. Android uses Google Play Billing exclusively (Google takes a 15% service fee under the Play reduced service fee tier once enrolled).

---

## 1. Play Console Identity & Phone Verification (Jalen's Step)

Google Play Console will not let you create paid subscription products or publish to any track until account verification is finished.

1. Sign in to [Google Play Console](https://play.google.com/console) as `getactive.engage@gmail.com` (Account ID `7140079334472353236`, "Get Active - Campus").
2. Complete the **identity verification** (government ID + phone verification) and **payments profile / payout bank account** setup.
3. Enroll in Google Play's **15% service fee tier** (for developers earning under $1M/year) under **Play Console -> Associated developer accounts / Service fee**.

---

## 2. Upload an Android Build to the Internal Testing Track

Google Play requires at least one Android build (`.aab`) with the `com.android.vending.BILLING` permission (automatically added by `expo-iap`) to be uploaded before you can activate subscription products.

1. Build a production Android App Bundle (`.aab`) for package `com.getactive.app` using EAS (`eas build --platform android --profile production`).
2. In Play Console, open **Get Active** -> **Testing -> Internal testing** -> **Create new release**.
3. Upload the `.aab` file and save/roll out to the Internal testing track (does not publish publicly).

---

## 3. Create Subscription Products (Exact IDs Must Match Code)

In Play Console, go to **Monetize with Play -> Products -> Subscriptions -> Create subscription** and create **both** subscriptions with these exact IDs:

| Plan                                  | Product ID (exact)          | Base Plan ID (exact) | Billing Period          | US Price      |
| ------------------------------------- | --------------------------- | -------------------- | ----------------------- | ------------- |
| **Active Member** (approved students) | `get_active_member_monthly` | `monthly`            | 1 month (auto-renewing) | **$4.99 USD** |
| **Active Alum** (verified alumni)     | `get_active_alum_monthly`   | `monthly`            | 1 month (auto-renewing) | **$7.99 USD** |

For each subscription:

1. Set the **Product ID** to the exact string above (lowercase, underscores only).
2. Add a **Base plan** with Base Plan ID `monthly`, auto-renewing, 1-month billing period.
3. Set **Grace period** to **3 days** (or 7 days) and **Account hold** to **30 days** (Play default).
4. Set **Price and availability** -> United States: **$4.99** (Active Member) / **$7.99** (Active Alum).
5. Click **Activate** on the base plan.

---

## 4. Link Google Cloud Project & Create Service Account

Project `get-active-519021` (project number `424851542895`) already exists in Google Cloud.

1. In [Google Cloud Console](https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com?project=get-active-519021), enable the **Google Play Android Developer API**.
2. Go to **IAM & Admin -> Service Accounts -> Create Service Account** in project `get-active-519021`:
   - Name: `play-billing-verifier`
   - Create a JSON key and download it securely (never commit it to git).
3. In **Google Play Console -> Users and permissions -> Invite new users**:
   - Enter the service account email (e.g. `play-billing-verifier@get-active-519021.iam.gserviceaccount.com`).
   - Under **App permissions**, add **Get Active** and grant:
     - **View financial data, orders, and cancellation survey responses**
     - **Manage orders and subscriptions**
   - Save / Invite user.

---

## 5. Set Up Pub/Sub Topic & Real-time Developer Notifications (RTDN)

RTDN lets Google Play notify our `play-rtdn` Edge Function immediately on renewals, grace periods, account holds, cancellations, expirations, refunds, and chargebacks.

1. In Google Cloud Console (project `get-active-519021`), enable the **Cloud Pub/Sub API**.
2. Create a Pub/Sub topic: `play-billing-rtdn`.
   - Full topic name: `projects/get-active-519021/topics/play-billing-rtdn`.
3. Grant **Pub/Sub Publisher** role on that topic to Google Play's publisher service account:
   `google-play-developer-notifications@system.gserviceaccount.com`.
4. Create a **Push Subscription** on `play-billing-rtdn`:
   - **Delivery type:** Push
   - **Endpoint URL (DEV first, then PROD):**
     - DEV: `https://vewkyqyamwawyxflxiln.supabase.co/functions/v1/play-rtdn`
     - PROD: `https://lqtbkuqvoiiljmnoixei.supabase.co/functions/v1/play-rtdn`
   - **Enable authentication:** Checked!
     - Select a Google Cloud service account (e.g. `play-rtdn-push@get-active-519021.iam.gserviceaccount.com`) with the **Service Account Token Creator** role.
     - **Audience:** set to the exact Endpoint URL above.
5. In **Google Play Console -> Monetize with Play -> Monetization setup -> Real-time developer notifications**:
   - Paste `projects/get-active-519021/topics/play-billing-rtdn`.
   - Click **Send test notification** and verify HTTP 200 `{"ok":true,"outcome":"test_notification"}`.

---

## 6. Configure Supabase Edge Function Secrets (DEV first, PROD after approval)

Set these secrets in Supabase (never commit values to git):

- `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`: full JSON contents of the `play-billing-verifier` service account key.
- `GOOGLE_PLAY_PACKAGE_NAME`: `com.getactive.app`
- `GOOGLE_PLAY_RTDN_AUDIENCE`: exact `play-rtdn` endpoint URL for that environment (DEV or PROD).
- `GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL`: email of the Pub/Sub push OIDC service account (e.g. `play-rtdn-push@get-active-519021.iam.gserviceaccount.com`).

> **Fail-closed safety:** Until `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` is set, `play-billing` verification returns HTTP 503 and **never** grants access without real Google Play verification.

---

## 7. Add License Testers & Test End-to-End

1. In **Google Play Console -> Setup -> License testing**, add tester Gmail addresses (e.g., Jalen's Android test Google account, Isabella, Ray) and set response to **RESPOND_NORMALLY**.
2. Install the Internal testing build on an Android device signed into a license tester Google account.
3. Verify:
   - Paywall displays **$4.99 / month** (Active Member) or **$7.99 / month** (Active Alum) from Google Play with no mention of Stripe or web pricing.
   - Test purchase completes with a Play test card (no real charge), verifies on the server, acknowledges, and turns on creator tools.
   - Test **Manage in Google Play**, **Restore purchases**, cancellation, and renewal/expiration (Play test subscriptions renew every 5 minutes).
   - Confirm a user who already holds a Stripe subscription is blocked from buying a duplicate Google Play subscription (and vice versa).
