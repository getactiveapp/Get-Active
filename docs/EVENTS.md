# Phase 4: Events

Spec Phase 4 covers discovery, details, search, filtering, registration, I'm Going and
reminders (spec §19, with §18 Home, §32 notifications, §33 search, §44 rate limiting and
secure uploads, §46 university separation, §50 pagination and image optimization).
Everything here runs against the real backend; nothing is mocked in the app.

## Screens

| Route              | What it does                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `(tabs)/events`    | Search (title, place, host), date filter (Upcoming, Today, Next 7 days, This weekend), category, sort, 20 per page |
| `events/[id]`      | Cover image, category, campus-time date and time, location (Open in Maps), host, description, tags, going count    |
|                    | Register / I'm Going, Can't go anymore, Share, and for hosts: Edit, Publish, Cancel (with reason), Delete draft    |
| `events/new`       | Create (creators only): cover image, title, description, category, up to 5 tags, start/end, place, capacity        |
| `events/[id]/edit` | Edit an upcoming draft or published event                                                                          |
| `events/mine`      | Going, Hosting, Past and cancelled                                                                                 |
| Home               | Recommended for you, Upcoming, Popular (5 each), plus "Create an event" for creators                               |
| Search             | Campus search now includes upcoming events                                                                         |

## Rules (migrations `1100`, `1200`, `1300`)

- **Who**: `events.view` to see published events at your university; `events.register`
  to register; `events.create` / `events.manage_own` for Faculty, Staff, Active Members and
  Active Alum; University Admins (`events.manage_any`) can edit, cancel or remove any event
  at their university, and those actions are written to the audit log.
- **Lifecycle**: draft → published → cancelled. Drafts are visible only to the host and
  admins. Published events can't go back to draft or be deleted by the host (they're
  cancelled, so people going are told). Cancelled and ended events can't be edited.
  Start times must be in the future when publishing or rescheduling. Max 14 days long.
- **Organizer** (`host_name`) is set by the database: an Active Member's approved
  organization, otherwise the creator's name. Clients can't change it, the creator, the
  university or `going_count`.
- **Registration**: one row per member per event. "Register" when the host requires it,
  otherwise "I'm Going"; both are the same record and both count toward capacity. The
  database locks the event row, so capacity can't be overshot. No RSVP changes after the
  event ends. Members see only their own registrations; hosts and admins see their
  events' registrations; everyone sees the count (popularity without identities).
- **Notifications**: registrants get "Event updated" when the time or place changes and
  "Event cancelled" (with the reason). `pg_cron` runs `private.send_event_reminders()`
  every 5 minutes: one "Starting soon" reminder in the hour before, and one "is
  starting" notification at the start. All respect notification preferences and open
  the event when tapped. Push delivery is Phase 12.
- **Recommendations**: interests that match event tags (x2), interest categories (x1)
  and categories of events you went to before (x1). Events you already registered for
  are left out. Popular = most going.
- **Rate limit**: 20 new events per creator per day.
- **Images**: private `event-images` bucket (5 MB, JPEG/PNG/WebP) at
  `<university>/<event>/<file>`. Only the event's managers can upload; members see images
  of events they can see (not drafts). The app resizes to 1280 px wide JPEG.
- **Times** are stored as instants and always shown and entered in the university's time
  zone (Central State: America/New_York), whatever the phone's zone.

## Defaults chosen

- Event categories reuse the 7 interest categories; tags reuse the interest catalog.
- Reminder timing: 1 hour before plus at start.
- "Popular" badge at 25 going.
- Event creation lives in Phase 4 because §19 says authorized creators manage their
  events and discovery needs real events. Organization-linked events and analytics are
  Phase 6; dashboards are Phase 10.
- Deleting an account deletes the events that account created.

## Testing

- `npm run test:db` adds `supabase/tests/events_test.sql` (about 70 checks).
- `npm test` adds `src/features/events/__tests__` and `src/__tests__/events.test.tsx`.
- DEV end-to-end: run the setup block of `scripts/e2e-dev-phase4.sql` on DEV, then
  `node --env-file=.env scripts/e2e-dev-phase4.mjs` (refuses any URL but DEV; waits for
  the real cron reminder, up to ~7 minutes), then the teardown block. Never on PROD.
