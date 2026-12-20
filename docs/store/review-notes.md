# Review notes (DRAFT) — sources fetched Dec 16, 2026

Sources: Apple App Review Guidelines https://developer.apple.com/app-store/review/guidelines/ (1.2, 3.1.1, 3.1.1(a), 3.1.3, 5.1.1(v));
Google "Understanding Google Play's app account deletion requirements" https://support.google.com/googleplay/android-developer/answer/13327111.

## User-generated content (Apple 1.2) — status

Apple requires: (1) filtering objectionable material, (2) reporting + timely response, (3) blocking users, (4) published contact info.

- Filtering: OpenAI moderation on HYPE MAN and Yard text; profanity/report pipeline. **Gap to check:** posts/comments filtering before publish.
- Report: yes (posts, members, Yard, events) with University Admin review queues. Blocking: yes (Blocked members).
- Contact info: ✅ Help & support in the app shows Getactive.engage@gmail.com and https://getactive-app.merlin.site/support (confirmed by Jalen, t102u). The support page itself still has to be published.
- Apple also expects users to agree to terms with zero tolerance for objectionable content: sign-up now links Terms (this PR).

## AI (HYPE MAN)

Generative AI chat; answers grounded in Get Active data + Open-Meteo weather; OpenAI as provider; safety/crisis handling and
moderation exist. Disclose in App Privacy (user content sent to a third-party AI provider) and in the privacy policy (done).

## Background location

- iOS: "Always" is optional and requested only after the member turns on automatic check-in; used for region monitoring of
  RSVP'd venues; no UIBackgroundModes location. Reviewer note: explain the toggle path (Profile → Privacy & safety / event screen).
- Google Play: ACCESS_BACKGROUND_LOCATION needs the **Permissions Declaration form** + a short video showing the in-app
  disclosure and the feature. In-app prominent disclosure must precede the system prompt (verify copy meets Google's
  "prominent disclosure" wording: what data, why, "even when the app is closed"). Alternative: drop background location on
  Android for v1 to avoid the review (decision).

## Payments — Stripe web checkout vs in-app purchase (Apple 3.1.1 / 3.1.1(a) / 3.1.3)

- Active Alum / Active Member unlock in-app features and status → digital subscription → Apple 3.1.1 says IAP is required.
- Current guideline text (fetched today): the anti-steering limits apply "except for apps on the United States storefront";
  3.1.1(a) says entitlements "are not required for developers to include buttons, external links, or other calls to action in
  their United States storefront apps."
- So: **US storefront** — a Stripe web checkout link is allowed. **Other storefronts** — must use IAP (or a regional
  StoreKit External Purchase entitlement), or hide the purchase button outside the US.
- Recommendation for v1: launch on the **US storefront only**, keep Stripe web checkout, and gate the buy button by storefront
  if other countries are ever added. Google Play: digital subscriptions must use Google Play Billing unless enrolled in a
  user-choice/external-offers programme in eligible regions — **needs a decision** (options: Play Billing for Android, or
  make purchases web-only with no in-app link on Android). Not legal advice; confirm before submission.

## Account deletion — audit

| Requirement                                                                    | Status                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Apple 5.1.1(v): in-app deletion if account creation is offered                 | ✅ Profile, Privacy & safety and Account status all show Delete account → public.delete_my_account()                                                                                                                                                                                 |
| Deletes the account and associated data                                        | ⚠️ DB rows: all FKs to auth.users/profiles cascade or set null (checked on DEV). **Storage files (photos) are NOT deleted** — DEV has 5 yard-photos objects whose owner no longer exists. Fix next run: server-side cleanup (Edge Function or storage cleanup on delete), DEV first. |
| Active subscriptions handled                                                   | ✅ deletion blocked until Stripe subscription is set to cancel (prevents further charges)                                                                                                                                                                                            |
| Google: in-app path                                                            | ✅                                                                                                                                                                                                                                                                                   |
| Google: **web link** to request deletion (entered in Play Console Data safety) | ❌ No hosted page yet — website confirmed: https://getactive-app.merlin.site/delete-account (t100u); draft page: docs/legal/delete-account.md; page still to be published with instructions + a request form or email. Decision.                                                     |
| Disclose retention of any data kept after deletion                             | ✅ privacy draft (audit log entries, Stripe records 90 days)                                                                                                                                                                                                                         |

## Reviewer notes / demo account

Apple and Google need a working **demo account** (verified, at a participating university) and notes on how to test check-in
(location-based — provide a test event with a large radius or explain manual check-in). To prepare once PROD has a university.
