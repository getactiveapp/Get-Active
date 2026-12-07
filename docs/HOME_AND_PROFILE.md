# Phase 3: Home & Core Navigation

Spec Phase 3 covers Home, navigation, personalization, search, notifications and profile
(spec §18, §32, §33, with §44/§46/§47/§50 for uploads, university separation and
performance). Everything listed here works against the real backend. Things whose content
comes from later phases (events, posts, The Yard) show honest empty states and say which
phase brings them.

## Screens

| Route                   | What it does                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `(tabs)/index` (Home)   | Greeting in campus time, university, HYPE MAN entry, your interests, role tools, latest 3 notifications, search and bell badge |
| `notifications`         | Paginated list (30 per page, "Load older"), tap = mark read + open, long-press = delete, Mark all read                         |
| `notification-settings` | One switch per §32 type. Account notifications are locked on                                                                   |
| `interests`             | Grouped picker, up to 10 interests                                                                                             |
| `search`                | Debounced campus search (≥2 characters, 20 per page, "More results")                                                           |
| `members/[id]`          | A member's photo, type, bio and interests, only if RLS lets you see them                                                       |
| `(tabs)/profile`        | Shows your photo, links to Interests and Notification settings                                                                 |
| `edit-profile`          | Adds profile photo: choose from library, take photo, or remove                                                                 |

All new screens are in the `app` guard (verified members only).

## Backend rules (migrations `000900`, `001000`)

- **Interests**: global catalog of 37 real categories (sports, arts, culture, community,
  career, lifestyle, academics). Members pick up to 10 (`private.limit_profile_interests`).
  Verified members of the same university with `posts.view` can read them; only the owner
  can change them.
- **Notifications**: rows are created only by the database (`private.notify`, SECURITY
  DEFINER). Clients can read, mark read (only `read_at` may change) and delete their own.
  `private.notify` respects `notification_preferences`; `account` is always delivered and
  can't be turned off (check constraint). Sources today: verification approved/declined
  and Active Member application approved/declined. Later phases call the same function.
  The table is in the `supabase_realtime` publication, so the unread badge updates live
  (RLS applies to Realtime). The app also re-counts when it returns to the foreground.
- **Search**: `public.search_campus(query, limit, offset)` is SECURITY DEFINER because
  organization names live on private application rows. It checks verified + `posts.view`
  itself, only searches the caller's university, escapes `LIKE` wildcards, clamps the
  limit to 1-50 and ignores queries under 2 characters. It returns verified Active Members
  by name, username or approved organization name.
- **Profile photos**: private `avatars` bucket, 2 MB max, JPEG/PNG/WebP only. Uploads only
  to `<your university>/<your id>/<file>`; reading is limited to your own university.
  `profiles.avatar_path` must point into your own folder (`private.validate_avatar_path`).
  The app resizes to 512×512 JPEG before upload, deletes the old file after a successful
  change, removes an orphaned upload if saving the path fails, and shows photos through
  1-hour signed URLs.

## Defaults chosen

- Interest catalog is shared across universities (can become per-university later).
- In-app notifications only; push uses the same rows and preferences in Phase 12.
- Photo library uses the system picker (no permission prompt); camera asks permission.
- Home sections for events and posts are empty states until Phases 4 and 7.

## Testing

- `npm run test:db` includes `supabase/tests/home_test.sql` (interests, notifications,
  preferences, realtime publication, search, storage policies).
- `npm test` includes unit tests and `src/__tests__/home-and-notifications.test.tsx`
  (Home, notifications, settings, interests, search → member profile).
- DEV end-to-end: run the setup block of `scripts/e2e-dev-phase3.sql` on DEV, then
  `node --env-file=.env scripts/e2e-dev-phase3.mjs` (refuses any URL but DEV), then the
  teardown block. Never run it on PROD.
