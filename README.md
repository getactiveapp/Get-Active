# Get Active

Get Active is a mobile student engagement and campus-life app for **iOS and Android**,
built from one shared React Native + Expo codebase. The full product spec lives with the
Get Active team. This repository follows its locked stack and 15-phase roadmap.

> **Status: Phase 5, Attendance.** I'm Going → I'm Here check-in with event check-in
> areas (geofences), a verification screen, attendance history, host attendance lists,
> admin voiding, optional automatic check-in on arrival, manual check-in with University
> Admin review and anti-abuse checks, all decided by the database, are built on
> Phases 1-4 (accounts and verification, personalized Home, notifications, interests,
> campus search, profile photos and events). Screens that belong to later phases show
> clear empty states. There is no fake data. See
> [docs/AUTH_AND_ACCOUNTS.md](docs/AUTH_AND_ACCOUNTS.md),
> [docs/HOME_AND_PROFILE.md](docs/HOME_AND_PROFILE.md), [docs/EVENTS.md](docs/EVENTS.md)
> and [docs/ATTENDANCE.md](docs/ATTENDANCE.md).

The original SwiftUI iOS app is kept unchanged in [`legacy-ios/`](legacy-ios/) for reference.
See [docs/LEGACY_IOS_NOTES.md](docs/LEGACY_IOS_NOTES.md) for what was carried over.

## Stack (spec §6)

| Layer      | Choice                                                                          |
| ---------- | ------------------------------------------------------------------------------- |
| Framework  | React Native + Expo SDK 58 (React Native 0.88, React 19.3)                      |
| Language   | TypeScript, `strict` + `noUncheckedIndexedAccess`                               |
| Navigation | Expo Router (file-based, typed routes)                                          |
| Backend    | Supabase (Auth, Postgres, Storage, Realtime, Edge Functions)                    |
| Builds     | EAS Build / Submit, Continuous Native Generation (no `ios/`, `android/` in git) |
| Platforms  | iOS and Android only. No web build (spec §7).                                   |

## Getting started

Prerequisites: a current Node LTS (verified on Node 24), npm, and either Xcode (iOS Simulator)
or Android Studio (emulator), or the Expo Go / a development build on a device.

```bash
npm install
cp .env.example .env        # then fill in your DEVELOPMENT Supabase URL + anon key
npm start                   # opens Expo dev tools; press i (iOS) or a (Android)
```

Without Supabase values the app still runs. The Welcome screen explains what's missing,
and development builds offer a **Preview app shell** button so you can browse navigation
and the design system. That button doesn't exist in preview or production builds.

### Environment variables

| Variable                        | Where               | Notes                                               |
| ------------------------------- | ------------------- | --------------------------------------------------- |
| `APP_VARIANT`                   | `.env` / `eas.json` | `development` (default), `preview`, `production`    |
| `EXPO_PUBLIC_SUPABASE_URL`      | `.env` / EAS env    | Public project URL                                  |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `.env` / EAS env    | Public anon/publishable key. RLS protects the data. |
| `EAS_PROJECT_ID`, `EXPO_OWNER`  | `.env` / EAS        | Set after `eas init`                                |

`EXPO_PUBLIC_*` values are compiled into the app and visible to anyone, so **never** put
a service-role key, Stripe secret, OpenAI key or any other secret in them. Secrets live
in Supabase Edge Function secrets or EAS secrets (spec §31, §48, §53). `.env` files are
git-ignored. Only `.env.example` is committed.

### Variants

| Variant     | App name             | iOS bundle id                   | Android package             | Scheme              |
| ----------- | -------------------- | ------------------------------- | --------------------------- | ------------------- |
| development | Get Active (Dev)     | `Active.Get.Get-Active.dev`     | `com.getactive.app.dev`     | `getactive-dev`     |
| preview     | Get Active (Preview) | `Active.Get.Get-Active.preview` | `com.getactive.app.preview` | `getactive-preview` |
| production  | Get Active           | `Active.Get.Get-Active`         | `com.getactive.app`         | `getactive`         |

The iOS bundle id is reused from the original Swift project so the existing App Store
Connect record can carry over. Android package names can't contain `-`, so Android
uses `com.getactive.app`.

## Scripts

| Script                                  | What it does                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| `npm start`                             | Start the Metro dev server                                                    |
| `npm run ios` / `android`               | Start and open on a simulator/emulator                                        |
| `npm run typecheck`                     | `tsc --noEmit`                                                                |
| `npm run lint`                          | ESLint (Expo config + Prettier)                                               |
| `npm run format`                        | Prettier write                                                                |
| `npm test`                              | Jest unit + navigation tests                                                  |
| `npm run test:db`                       | Apply all migrations to a throwaway local Postgres and run the RLS test suite |
| `npm run doctor`                        | `expo-doctor` dependency and config checks                                    |
| `npm run export:ios` / `export:android` | Production JS bundle export (CI smoke test)                                   |
| `npm run verify`                        | typecheck + lint + format check + tests                                       |

### Database

SQL migrations live in [`supabase/migrations`](supabase/migrations). With the Supabase CLI:

```bash
npx supabase login
npx supabase link --project-ref <dev-project-ref>
npx supabase db push            # apply migrations to the linked DEV project
npx supabase gen types typescript --linked --schema public > src/types/database.ts
```

`npm run test:db` runs the migrations, [`supabase/tests/rls_test.sql`](supabase/tests/rls_test.sql), [`supabase/tests/auth_test.sql`](supabase/tests/auth_test.sql), [`supabase/tests/home_test.sql`](supabase/tests/home_test.sql) , [`supabase/tests/events_test.sql`](supabase/tests/events_test.sql) and [`supabase/tests/events_followup_test.sql`](supabase/tests/events_followup_test.sql)
against plain PostgreSQL 15+ (set `PGHOST`/`PGPORT`/`PGUSER`). It uses a small shim for the
Supabase `auth` schema and roles, so it needs no Docker.

### Builds (EAS)

```bash
npm i -g eas-cli && eas login && eas init         # once
eas build --profile development --platform ios    # dev client (simulator)
eas build --profile preview --platform android    # internal APK
eas build --profile production --platform all     # store builds
```

## Project structure

```
src/
  app/                 Expo Router routes (file = screen)
    _layout.tsx        Providers, splash, auth-guarded root stack
    (auth)/            Welcome, sign in, sign up (signed-out only)
    (tabs)/            Home, Events, Social, The Yard, Profile (signed-in only)
    hype-man.tsx       HYPE MAN modal
  components/ui/       Design-system components
  theme/               Color, typography and spacing tokens, light/dark ThemeProvider
  config/env.ts        Typed, validated runtime config
  lib/supabase/        Supabase client + Keychain/Keystore session storage
  features/            auth (session), rbac (permissions), profile
  types/database.ts    Database types (regenerate from Supabase)
supabase/
  migrations/          Schema, RBAC and RLS
  tests/               Local Postgres shim + RLS regression tests
  seed.sql             Dev-only seed (Central State University)
legacy-ios/            Original SwiftUI app (reference only)
docs/                  Architecture and notes
```

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Roadmap (spec §58)

Each phase is planned, built, tested, fixed, verified and approved before the next begins.

| Phase | Scope                                                                                                                           | Status      |
| ----- | ------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 1     | **Project Foundation**: architecture, navigation, design system, environments, DB/auth architecture, roles, security foundation | ✅ Approved |
| 2     | **Authentication & Accounts**: all six account types, verification, profiles, permissions                                       | ✅ Approved |
| 3     | **Home & Core Navigation**: personalization, search, notifications, profile                                                     | ✅ Approved |
| 4     | **Events**: discovery, details, search, filtering, registration, I'm Going, reminders                                           | ✅ This PR  |
| 5     | Attendance: geofencing, I'm Going → I'm Here, verification, history, anti-abuse                                                 |             |
| 6     | Organizations / Active Members: profiles, event creation, posts, analytics                                                      |             |
| 7     | Social: feed, posts, interactions, sharing, Friend Finder, Next Door                                                            |             |
| 8     | HYPE MAN: AI assistant, campus info, weather, recommendations, safety                                                           |             |
| 9     | The Yard: marketplace, services, trading, giveaways, auctions, moderation                                                       |             |
| 10    | Faculty / Staff / University Admin dashboards and management                                                                    |             |
| 11    | Alumni / Active Alum                                                                                                            |             |
| 12    | Notifications & Engagement                                                                                                      |             |
| 13    | Security / Privacy / Safety                                                                                                     |             |
| 14    | Full Testing & Optimization                                                                                                     |             |
| 15    | Production & Store Launch                                                                                                       |             |
