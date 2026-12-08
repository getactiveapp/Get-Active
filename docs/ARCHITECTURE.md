# Get Active Architecture

This document records the Phase 1 architectural decisions. Per spec §6, the
architecture changes only when there's a strong, documented technical reason. Add
an entry under "Decision log" when that happens.

## 1. App layers

```
Expo Router routes (src/app)        ← screens: compose components, call feature hooks
        │
Feature modules (src/features/*)    ← hooks and state per domain (auth, rbac, profile, …)
        │
Platform services (src/lib/*)       ← Supabase client, logger, later: location, push
        │
Config (src/config)                 ← validated env, app variant
```

- **Screens never talk to Supabase directly.** They use feature hooks, which return
  explicit `idle | loading | ready | error` states so every screen can render real
  loading, empty and error UI (spec §51).
- **Design-system components** (`src/components/ui`) are the only place raw styling
  decisions live. Screens use tokens from `useTheme()`.
- Path aliases: `@/…` → `src/…`, `@/assets/…` → `assets/…`.

## 2. Navigation

`src/app/_layout.tsx` wraps the app in
`SafeAreaProvider → ThemeProvider → SessionProvider → MyProfileProvider` and renders a root
`Stack` whose `Stack.Protected` groups follow `resolveAccess()`
(`src/features/auth/access.ts`):

| Access     | When                                 | Screens                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`     | signed out                           | `(auth)`: `welcome`, `sign-up`, `sign-in`, `verify-email`, `forgot-password`, `auth-callback`                                                                                                                                                                                                                                                                                                                                                |
| `recovery` | signed in from a password-reset link | `update-password` only                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `account`  | signed in, profile not verified      | `account-status`, `update-password`                                                                                                                                                                                                                                                                                                                                                                                                          |
| `app`      | verified member (or dev preview)     | `(tabs)`, `hype-man`, `edit-profile`, `active-member`, `review-accounts`, `review-applications`, `notifications`, `notification-settings`, `interests`, `search`, `members/[id]`, `events/[id]`, `events/[id]/edit`, `events/new`, `events/mine`, Phase 5 attendance screens, `organizations`, `organizations/new`, `organizations/[id]` (+ `edit`, `officers`, `analytics`), `analytics`, `posts/new`, `posts/[id]/edit`, `update-password` |

The native splash screen stays visible while the saved session and profile load, so
users never see a flash of the wrong screen. See [AUTH_AND_ACCOUNTS.md](AUTH_AND_ACCOUNTS.md). Unknown routes go to `+not-found`.
Each route exports a shared `ErrorBoundary` that shows a friendly message and logs the
technical error.

Route guards only control navigation and are **not** a security boundary (see §5).

## 3. Design system

- **Colors** (`src/theme/colors.ts`): brand red `#EC261C` (sampled from the official
  G + A logo), black `#0A0A0A`, white. Accents are vibrant blue, green, yellow and orange,
  used for categories, status, badges and charts (spec §3). Light and dark palettes
  follow the device setting. Primary buttons use red-600 in light mode for AA text contrast.
- **Typography**: system fonts (SF Pro / Roboto) with a fixed scale. Dynamic Type is
  respected, capped at 1.6× to protect layouts.
- **Spacing**: 4-pt scale, radii, and a 48-pt minimum touch target.
- **Components**: `Text`, `Button` (primary/secondary/outline/ghost/danger, loading),
  `Card`, `Input` (label, hint, error), `Screen` (safe area, scroll, pull-to-refresh,
  keyboard avoidance), `EmptyState`, `LoadingState`, `ErrorState`, `Badge`, `Logo`.
  All of them set accessibility roles, labels and states.
- **Logo**: `assets/brand/ga-logo-master.png` is the official G+A mark (red letters,
  white outline). App icons, the splash mark and the in-app `logo-mark` (including
  @2x/@3x) are generated from it by `scripts/generate-brand-assets.py`. Do not
  redesign or recolor the mark.

## 4. Environments

`app.config.ts` reads `APP_VARIANT` (`development` | `preview` | `production`) and sets
the app name, bundle id / package, and URL scheme for each variant, so all three install
side by side. Each variant should point at its **own** Supabase project. Development
never uses production data (spec §48). `eas.json` maps build profiles to variants and to
EAS environments, where the matching `EXPO_PUBLIC_SUPABASE_*` values are stored.

`src/config/env.ts` validates the Supabase values. It requires https (localhost is
allowed outside production) and rejects the `.env.example` placeholders. When they're
missing, the Supabase client is `null` and the UI shows a setup message instead of
crashing.

## 5. Security model

**The database is the security boundary. The client is never trusted to decide its own
permissions** (spec §16, §47).

### Auth sessions

- Supabase Auth with PKCE. Sessions are stored only in the iOS Keychain / Android Keystore
  through `expo-secure-store` (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`). Sessions larger than
  SecureStore's ~2 KB limit are chunked. Nothing goes to AsyncStorage.
- Token auto-refresh runs only while the app is in the foreground.
- Android `allowBackup` is off, so tokens are never copied off the device.
- Local Supabase config requires email confirmation, 10+ character passwords with mixed
  case and digits, and secure password change.

### RBAC

- `account_type` enum: `student`, `faculty`, `staff`, `active_member`, `alumni`, `active_alum`.
- **University Admin is a separate role** stored in `university_admins`, scoped per
  university. It's not an account type (spec §8, §15).
- `permissions` holds the catalog of 30 keys like `events.create` or `posts.create`.
  `role_permissions` maps roles to their default permissions.
  `user_permission_grants` holds individual, auditable grants for the spec's "when
  authorized" cases, such as a Faculty member approving Active Members. Only permissions
  marked `grantable` can be granted, and only to verified members of the same university.
- A role's permissions apply **only after the account's university affiliation is
  verified**. Unverified accounts have no permissions beyond reading their own profile.
- `private.has_permission(permission, university_id)` is used by every RLS policy. It's
  `SECURITY DEFINER` in a `private` schema that the Data API doesn't expose.
- `public.my_permissions()` returns the caller's effective permissions. The app uses it
  (`usePermissions`) only to shape the UI, and it fails closed: the permission set is empty
  while loading or after an error.
- `src/features/rbac/permissions.ts` mirrors the catalog and defaults in TypeScript. A
  unit test parses the SQL migration so the two can't drift apart.

Default permissions follow the spec:

| Capability                                             | Student | Faculty | Staff | Active Member | Alumni | Active Alum | Univ. Admin |
| ------------------------------------------------------ | :-----: | :-----: | :---: | :-----------: | :----: | :---------: | :---------: |
| View / register for events, I'm Going                  |    ✓    |    ✓    |   ✓   |       ✓       |   ✓    |      ✓      |      ✓      |
| I'm Here check-in, own attendance                      |    ✓    |    ✓    |   ✓   |       ✓       |        |             |      ✓      |
| Friend Finder, Next Door                               |    ✓    |    ✓    |   ✓   |       ✓       |        |             |      ✓      |
| HYPE MAN, The Yard (browse / list)                     |    ✓    |    ✓    |   ✓   |       ✓       |   ✓    |      ✓      |      ✓      |
| **Create posts**                                       |         |    ✓    |   ✓   |       ✓       |        |      ✓      |      ✓      |
| Create / manage own events, own analytics, AI feedback |         |    ✓    |   ✓   |       ✓       |        |      ✓      |      ✓      |
| Organization profiles                                  |         |         |       |       ✓       |        |             |      ✓      |
| University-wide analytics                              |         |    ✓    |       |               |        |             |      ✓      |
| Approve Active Member applications                     |         |  grant  |       |               |        |             |      ✓      |
| Users, roles, settings, moderation, audit              |         |         |       |               |        |             |      ✓      |

### Integrity rules enforced in SQL

- New profiles are created by a trigger on `auth.users`. Sign-up can request only
  `student`, `faculty`, `staff` or `alumni` (anything else is refused), must match the
  university's email rule, and every new account starts `unverified`. Students become
  verified when their `.csu` email is confirmed; Faculty, Staff and Alumni go to `pending`
  for University Admin review. `active_member` needs an approved application (Students
  only). `active_alum` will need a verified paid subscription (Stripe, a later phase).
  Details: [AUTH_AND_ACCOUNTS.md](AUTH_AND_ACCOUNTS.md).
- Users can edit their own profile details but never their `account_type` or verification
  state. They also can't change their university after verification. These rules are
  enforced by trigger, not by RLS alone.
- Active Member applications: a verified Student applies. The applicant can edit or
  withdraw only while the application is pending. Approval or rejection goes only through
  `review_active_member_application()`, which checks the permission, blocks self-review,
  upgrades the account and writes an audit record.
- `audit_log` is append-only. Clients can't insert, update or delete rows. Admins with
  `audit_log.view` can read their own university's records. Role grants and revocations,
  privileged profile changes, and application decisions are all audited automatically.
- Multi-university isolation: verified members see only verified members of their own
  university, and admins are scoped to their university (spec §46).

### Verifying it

`npm run test:db` runs the assertions in `rls_test.sql`, `auth_test.sql` and `home_test.sql` covering anonymous access, role escalation,
cross-university access, self-approval, audit log tampering, grant abuse and more
(spec §56 "Security").

## 6. Data model (Phases 1-6)

```
auth.users 1─1 profiles ─┬─ universities ─┬─ university_email_rules
                         │                ├─ university_admins (user ↔ university)
                         │                └─ user_permission_grants
                         ├─ active_member_applications
                         ├─ profile_interests ─ interests
                         ├─ notifications (university_id, realtime)
                         ├─ notification_preferences, event_reminder_preferences
                         ├─ storage: avatars/<university_id>/<user_id>/…
                         ├─ events (university_id) ─ event_registrations ─ event_reminder_deliveries (private)
                         ├─ storage: event-images/<university_id>/<event_id>/…
                         ├─ organizations (university_id, owner_id) ─┬─ organization_members (owner/officers)
                         │                                          ├─ organization_followers
                         │                                          ├─ events.organization_id
                         │                                          └─ storage: organization-logos/<university_id>/<org_id>/…
                         └─ posts (author_id, organization_id?, event_id?) ─ storage: post-images/<university_id>/<post_id>/…
permissions ─ role_permissions
audit_log
```

Later phases add events, registrations, attendance and geofences (with
`university_id`), organizations, posts and interactions, Yard listings and moderation,
HYPE MAN context, and subscriptions. Each new table gets RLS in the same
migration that creates it, plus tests in `supabase/tests`.

## 7. Platform rules

- iOS and Android only (`platforms: ['ios', 'android']`). No web target.
- Continuous Native Generation: native projects are generated by `expo prebuild` / EAS
  and aren't committed. Native config lives in `app.config.ts` and config plugins.
- iPad is off for now (`supportsTablet: false`) to keep the first store review focused.
  This can be revisited later.
- No direct messaging anywhere (spec §17). The legacy Messages/Chat screens are not ported.

## Decision log

| Date       | Decision                                                                 | Reason                                                                                    |
| ---------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| 2026-12-07 | Reuse iOS bundle id `Active.Get.Get-Active`; Android `com.getactive.app` | Keep the existing Apple record. Android doesn't allow `-` in package names.               |
| 2026-12-07 | Chunked SecureStore session storage instead of AsyncStorage + encryption | Keeps tokens in the Keychain/Keystore only, with no extra crypto dependency               |
| 2026-12-07 | Elevated permissions require verified affiliation                        | Spec §9-§14 require verification, and it blocks role escalation by sign-up metadata       |
| 2026-12-07 | Per-user grants for "when authorized" permissions                        | Spec §10 says Faculty approve Active Members only when authorized                         |
| 2026-12-07 | `react-dom` pinned as a dependency                                       | Required peer of Expo Router's internals. It's not used to build a web target.            |
| 2026-12-07 | Central State University added by migration, not seed                    | It's the real launch school, so DEV and PROD must have the identical row                  |
| 2026-12-07 | `university_email_rules` replaces `university_email_domains`             | One domain carries both student (`.csu`) and employee addresses                           |
| 2026-12-07 | Faculty, Staff and Alumni verified by a University Admin                 | Email can't tell faculty from staff, and alumni have no campus email                      |
| 2026-12-07 | Active Member applications limited to Students                           | Approval replaces the account type; other types would lose their own permissions          |
| 2026-12-07 | Account deletion as a SQL RPC instead of an Edge Function                | Same effect (deletes the Auth user, cascades), less infrastructure, fully tested          |
| 2026-12-07 | Notifications are created only by SQL (`private.notify`)                 | Clients can't forge alerts; preferences are enforced in one place                         |
| 2026-12-07 | `search_campus` as a checked SECURITY DEFINER RPC                        | Org names live on private applications; the function re-checks verified + campus          |
| 2026-12-07 | Private `avatars` bucket with signed URLs, same-university read          | Spec §46 separates universities; public URLs would leak photos across campuses            |
| 2026-12-07 | One registration record for "Register" and "I'm Going"                   | Spec lists both; one record keeps capacity, reminders and Phase 5 check-in simple         |
| 2026-12-07 | Event reminders via `pg_cron` inside Supabase                            | No outside service; runs next to the data and respects preferences                        |
| 2026-12-07 | Event creation included in Phase 4                                       | §19 "authorized creators can manage their events"; discovery needs real events            |
| 2026-12-07 | Event audience stored as `events.host_kind`, set at creation             | Alumni see school events (Admin, Faculty, Staff, Active Alum); one column keeps RLS cheap |
| 2026-12-07 | Reminder ledger `private.event_reminder_deliveries`, cron every minute   | Claim-before-send makes reminders idempotent; 15-minute reminders stay on time            |
| 2026-12-07 | Ticket links only, no in-app payments                                    | Jalen: hosts link to Posh, Eventbrite, etc.; https-only, checked in the database          |
| 2026-12-08 | Approval creates the Active Member's organization (trigger)              | The application already holds name, category and description; no second form              |
| 2026-12-08 | Organization audience from `kind` (admin-created = school)               | Reuses the alumni rule (`event_host_kind`) for organizations, their events and posts      |
| 2026-12-08 | Officers only via `add_organization_officer`; followers count only       | Owner controls who manages; follower identities are never exposed                         |
| 2026-12-08 | Creator analytics as aggregate-only RPCs                                 | Managers see counts, not attendee names; dashboards stay in Phase 10                      |
