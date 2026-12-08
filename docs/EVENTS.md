# Phase 4: Events

Spec Phase 4 covers discovery, details, search, filtering, registration, I'm Going and
reminders (spec §19, with §18 Home, §32 notifications, §33 search, §44 rate limiting and
secure uploads, §46 university separation, §50 pagination and image optimization).
Everything here runs against the real backend; nothing is mocked in the app.

## Screens

| Route                 | What it does                                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `(tabs)/events`       | Search (title, place, host), date filter (Upcoming, Today, Next 7 days, This weekend), category, sort, 20 per page                                 |
|                       | Filter button next to search: filter by your interests (any match), or jump to editing them                                                        |
| `events/[id]`         | Cover image, category, campus-time date and time, location (Open in Maps), host, description (with **Where:** name and address), tags, going count |
|                       | Register / I'm Going, Can't go anymore, Get tickets (outside link), Share, tappable links in the description                                       |
|                       | For hosts: Edit, Publish, Cancel (with reason), Delete draft                                                                                       |
| `events/new`          | Create (creators only): cover image, title, description, category, up to 5 tags, start/end, place, capacity,                                       |
|                       | ticket link; says who will see the event (alumni rule)                                                                                             |
| `events/[id]/edit`    | Edit an upcoming draft or published event                                                                                                          |
| `events/mine`         | Going, Hosting, Past and cancelled                                                                                                                 |
| Home                  | Swipeable cover-image carousel: **Featured** (admin picks) or, with none, **Top picks** (Popular 100+, then                                        |
|                       | recommended, then busiest, then soonest). Then Recommended for you (only when Featured is shown) and Upcoming.                                     |
|                       | Floating HYPE MAN bubble; notifications bell in the header. Interests, Active Member and admin tools are on Profile                                |
| Event page (admins)   | "Feature on Home" switch for University Admins                                                                                                     |
| Notification settings | Early reminder times: 1 day, 1 hour, 15 minutes before (any or none); the at-start notice is always on                                             |
| Search                | Campus search now includes upcoming events                                                                                                         |

## Rules (migrations `1100` to `1800`)

- **Who**: `events.view` to see published events at your university; `events.register`
  to register; `events.create` / `events.manage_own` for Faculty, Staff, Active Members and
  Active Alum; University Admins (`events.manage_any`) can edit, cancel or remove any event
  at their university, and those actions are written to the audit log.
- **Featured (1800, DEV only until approved)**: `public.event_features`, one row per
  featured event. Only University Admins of the event's university can add or remove rows
  (RLS); rows can't be edited; the database sets the university, admin and time; only
  published, upcoming events; at most 10 per university. Every feature/unfeature is written
  to the audit log. Reading a feature requires being able to read the event, so the alumni
  rule carries over.
- **Interest filter (1800)**: `search_events(p_tags)` matches events tagged with any of the
  given interests.
- **Lifecycle**: draft → published → cancelled. Drafts are visible only to the host and
  admins. Published events can't go back to draft or be deleted by the host (they're
  cancelled, so people going are told). Cancelled and ended events can't be edited.
  Start times must be in the future when publishing or rescheduling. Max 14 days long.
- **Alumni see school events only** (Jalen, Dec 7; migrations `1400`, `1700`). Every event
  gets a `host_kind` from the database when it is created: `university` when the creator
  is a University Admin, Faculty, Staff or Active Alum at that university, otherwise
  `member` (Active Members such as organizations and promoters). Alumni and Active Alum
  accounts see only `university` events, plus events they created themselves; Students,
  Faculty and Staff see both. University Admins see everything. The rule is enforced in
  the events RLS policy (so `search_events`, `recommended_events`, Home and the details
  page follow it), in campus search, in the registration lock (an alum can't RSVP to a
  member event), in event-image access, and in change notices and reminders (a student
  who becomes an alum stops hearing about member events they RSVP'd to). `host_kind`
  can't be set or changed by clients.
- **Ticket links** (`1400`): no in-app payments. Hosts may add `ticket_url`, an `https://`
  link (real domain, up to 500 characters) to an outside platform such as Posh or
  Eventbrite. The database trims it and refuses anything else (trigger plus a table
  constraint). The details page shows "Get tickets", which opens the browser, with a note
  that the outside platform sells the tickets. Web links in descriptions are tappable.
- **Organizer** (`host_name`) is set by the database: an Active Member's approved
  organization, otherwise the creator's name. Clients can't change it, the creator, the
  university or `going_count`.
- **Registration**: one row per member per event. "Register" when the host requires it,
  otherwise "I'm Going"; both are the same record and both count toward capacity. The
  database locks the event row, so capacity can't be overshot. No RSVP changes after the
  event ends. Members see only their own registrations; hosts and admins see their
  events' registrations; everyone sees the count (popularity without identities).
- **Notifications**: registrants get "Event updated" when the time or place changes and
  "Event cancelled" (with the reason). Push delivery is Phase 12; taps open the event.
- **Reminders** (`1500`, `1600`): members choose early reminders in Notification settings
  (`event_reminder_preferences.minutes_before`, any of 1440 / 60 / 15, or none). No choice
  yet = 1 hour before. The "is starting" notice always goes out, so the Event reminders
  category can no longer be switched off. `pg_cron` runs `private.send_event_reminders()`
  every minute. Each reminder is claimed in `private.event_reminder_deliveries`
  (event, member, reminder, start time) before it is written, so overlapping runs can't
  send duplicates. If several are due at once (for example after a reschedule) only the
  closest is sent ("Starting soon" for 1 hour / 15 minutes, "Coming up" for 1 day). An
  RSVP made after a reminder's moment doesn't trigger that reminder instantly, unless the
  host moved the start after you RSVP'd (`events.rescheduled_at`), in which case you're
  reminded for the new time. A reschedule starts the reminders over for the new time.
- **Recommendations**: interests that match event tags (x2), interest categories (x1)
  and categories of events you went to before (x1). Events you already registered for
  are left out. "Most popular" sorts by going count; the Popular badge and Home's Popular
  list need 100 or more going.
- **Rate limit**: 20 new events per creator per day.
- **Images**: private `event-images` bucket (5 MB, JPEG/PNG/WebP) at
  `<university>/<event>/<file>`. Only the event's managers can upload; members see images
  of events they can see (not drafts). The app resizes to 1280 px wide JPEG.
- **Times** are stored as instants and always shown and entered in the university's time
  zone (Central State: America/New_York), whatever the phone's zone.

## Defaults chosen

- Event categories reuse the 7 interest categories; tags reuse the interest catalog.
- Reminder choices: 1 day, 1 hour, 15 minutes (default 1 hour), plus the at-start notice
  (Jalen: "people should be able to pick their own times but a reminder will always
  happen when the event starts").
- "Popular" at 100 or more going (Jalen).
- Active Alum events are school events, so regular alumni see them (Jalen: "Active alum
  events will count as a school event so regular alumni accounts can see those as well";
  migration `1700`, which also relabels any existing Active Alum events).
- `host_kind` is fixed when an event is created. If a host's role changes later, their
  existing events keep their audience.
- Event creation lives in Phase 4 because §19 says authorized creators manage their
  events and discovery needs real events. Organization-linked events and analytics are
  Phase 6; dashboards are Phase 10.
- Deleting an account deletes the events that account created.

## Testing

- `npm run test:db` adds `supabase/tests/events_test.sql`,
  `supabase/tests/events_followup_test.sql` (alumni rule, ticket links, reminder times) and
  `supabase/tests/featured_test.sql` (admin-only featuring, audit, visibility, interest filter).
- `npm test` adds `src/features/events/__tests__` and `src/__tests__/events.test.tsx`.
- DEV end-to-end: run the setup block of `scripts/e2e-dev-phase4.sql` on DEV, then
  `node --env-file=.env scripts/e2e-dev-phase4.mjs` (refuses any URL but DEV; waits for
  the real cron reminder and at-start notice, about 4 minutes), then the teardown block.
  Never on PROD.

## Location is required (Phase 5 decision)

A published event must have an **address** (at least 5 characters) and a **description** (at least 10), so people always know where to go. The database enforces it for any client (`events_require_location` trigger, migration `20261207002300`); the form requires both and the event page shows the location twice: the location row with **Open in Maps**, and **Where:** under About. Drafts can stay incomplete. There is no map picker (it would need a maps/geocoding service); the address is text.

## Organizations host events (Phase 6)

Organization managers pick **Hosted by** when creating an event. The organizer name is the
organization's name (kept in sync on rename), the event lists on the organization's page,
and followers are notified when it's published. The organization can't be changed after
creation, and suspended organizations can't host. See [ORGANIZATIONS.md](ORGANIZATIONS.md).
