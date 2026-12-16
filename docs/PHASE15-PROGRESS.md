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
