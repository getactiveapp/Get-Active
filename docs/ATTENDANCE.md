# Attendance: I'm Going → I'm Here (Phase 5)

Spec §20 (I'm Going → I'm Here), §21 (geofencing), §22 (attendance), §32 (attendance
notifications), §31/§56 (attendance manipulation). Migrations
`20261207001900_attendance.sql`, `20261207002000_attendance_policy_tuning.sql`,
`20261207002100_check_in_area_cascade_fix.sql`, `20261207002200_attendance_pending_status.sql`
and `20261207002300_attendance_decisions.sql`. Jalen's decisions on the open questions are
built in (see **Decisions** below). **DEV only until approved for PROD** (migration 1800 is
the only Phase 5 prerequisite applied to PROD).

## Decisions (Jalen's answers, now built)

| #   | Decision                                                                                                            | What was built                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | I'm Here works in the foreground **and** in the background, in case location isn't set to Always.                   | **While Using** location keeps the in-app **I'm Here** button. **Always** is an optional upgrade ("Automatic check-in" card, plain explanation, off by default, can be turned off). See _Automatic check-in_ below.                                                                                                                                                                                                                          |
| 2   | Alumni and Active Alum can check in at events they can see.                                                         | `attendance.check_in` and `attendance.view_own` are granted to Alumni and Active Alum. The audience rule `private.event_audience_allows` still applies inside `check_in` and `manual_check_in`, so they only reach school events (Faculty, Staff, Active Alum and University Admin hosted), never student-only or member-only ones.                                                                                                          |
| 3   | Default radius **50 m**; keep 50/100/200/400.                                                                       | Column default and the app default are 50 m. The radius choices are unchanged. **GPS accuracy rule: ±30 m or better** (was ±100 m). Why: with ±100 m allowed, a 50 m area would be meaningless, because a phone that could be 100 m off could "be" inside from a block away. 30 m is what a phone with a clear sky view normally reaches; indoors it may need a step outside, and the manual form covers phones that can't.                  |
| 4   | Hosts can't check people in by hand. No GPS / location unavailable → manual form (name, class year, student email). | Hosts have no way to create attendance for anyone. The member sends a **manual check-in request**, a University Admin approves or rejects it. See _Manual check-in_ below.                                                                                                                                                                                                                                                                   |
| 5   | Only University Admins can remove a check-in.                                                                       | `revoke_attendance` and `review_manual_attendance` check `private.is_university_admin`. Hosts, Staff with `events.manage_any`, and an admin of another university are refused (database tests cover each).                                                                                                                                                                                                                                   |
| 6   | Campus-wide geofences (The Yard, safety) are out of scope for now.                                                  | Not built. Phase 5 only has per-event check-in areas. Campus-wide areas are a later phase.                                                                                                                                                                                                                                                                                                                                                   |
| 7   | No map picker. Event location is required and shown clearly.                                                        | Events can't be published without an **address** (≥ 5 characters) and a **description** (≥ 10 characters). Enforced in the database (`events_require_location` trigger, so it holds for any client) and in the form. The event page shows the location row (name, address, **Open in Maps**) and repeats **Where: name, address** under **About**. Drafts can stay incomplete. Hosts still set the check-in centre by standing at the venue. |

## What members see

| Where                                            | What                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Event page, not going                            | "I'm Here" card: tap I'm Going first.                                                                                                                                                                                                                                                                                                                                          |
| Event page, going, before the window             | When I'm Here opens (e.g. 15 minutes before the start) and how close you need to be. The optional **Automatic check-in** card.                                                                                                                                                                                                                                                 |
| Event page, window open                          | Asks for location ("While Using the App") with a plain explanation, or points to Settings if it was denied. Then shows live distance; the **I'm Here** button turns on only inside the area with a precise (±30 m) fix. If the phone can't give a usable location (denied, Location Services off, can't read it, GPS too weak) a **Check in without location** button appears. |
| Verification screen (`/events/[id]/here`)        | Takes one fresh high-accuracy fix, sends it to the database, and shows the result: checked in (with time) or the reason (too far, GPS too weak, simulated location, too many tries, not open, ended…). Try again where it helps; **Check in without location** if the phone couldn't read a location.                                                                          |
| Manual check-in (`/events/[id]/manual-check-in`) | Full name, class year, student email, and why location isn't working. Checked against the university's student email rule and the account before it is sent. Ends on "Sent for review".                                                                                                                                                                                        |
| Event page, checked in / pending / removed       | "You're here ✓ Checked in at 7:04 PM" (no "Can't go anymore"); "Check-in sent for review" while a manual request is pending; "Check-in removed" with the reason if an admin removed or rejected it.                                                                                                                                                                            |
| Profile → Attendance history (`/attendance`)     | Your verified, pending and removed check-ins, newest first, plus the Automatic check-in switch.                                                                                                                                                                                                                                                                                |
| Notifications (category _Attendance_)            | "I'm Here is open: …" when the window opens (once, if you're going and not checked in), "You're checked in: …", and "Check-in approved / not approved" for manual requests. Members can turn these off in Notification settings. These are in-app notifications; lock-screen push delivery arrives with Phase 12.                                                              |

## Automatic check-in (optional "Always" location)

- The member opens the **Automatic check-in** card (event page or Attendance history) and taps
  **Turn on automatic check-in**. We ask for While Using, then Always, with a plain reason.
  If they refuse, nothing breaks: the card says so, and **I'm Here** still works with the
  button. They can turn it off any time; signing out stops it.
- The app registers one OS geofence per event the member is going to (soonest first, 20 at
  most because iOS allows 20 per app) using `expo-location` `startGeofencingAsync` and
  `expo-task-manager`. Events where the member has a _pending_ manual request are still watched, so a good GPS arrival can upgrade that request to verified; events with a verified or removed record aren't. No continuous tracking, no foreground service, and iOS's
  "location updates" background mode is not used.
- When the phone reports that the member **entered** the area, the app wakes, takes one
  fresh fix, and calls the same `public.check_in` with `p_source = 'background'`. The
  database applies every rule exactly as for a tap (permission, I'm Going, window, ±30 m
  accuracy, real radius, simulated locations, attempt limits), so nothing is decided on the
  phone. It retries twice, 8 seconds apart, while the member walks in, then gives up. On
  success the member gets the "You're checked in" notification and the record says
  `method = background`.
- **Honest limits.** (a) The OS can't reliably monitor circles under about 100 m, so the
  phone watches `max(radius, 100 m)` and the server still enforces the real radius: someone
  who only reaches the outer ring needs the in-app button. (b) The OS reports an entry once.
  If someone walks in before the window opens, the server says "not open yet" and that
  entry is spent; the in-app button still works. (c) The check-in confirmation is an in-app
  notification; a lock-screen push comes with Phase 12. (d) The OS may delay or skip
  geofence events when the phone is off, in low-power mode, or has location restricted.
  Manual and in-app routes are the fallback.
- Privacy: only the event centres go to the phone's geofencing service; no member
  coordinates are stored (same as before).

## Manual check-in (phones with no usable GPS)

Simplest honest design: **a manual check-in is never "verified" until a University Admin says so.**

1. The member taps **Check in without location** (only offered when location is denied, off,
   unreadable or too weak) and fills in full name, class year and student email.
2. `public.manual_check_in` validates: the name (first and last), the class year (1950 to
   this year + 8), the email against the university's **student email rule** (Faculty and
   Staff use their own rule), and, for Student, Active Member, Faculty and Staff accounts, that
   it is the **same school email as their account**. Alumni and Active Alum use a student
   address that can differ from their sign-up email. Same audience, event-published and
   I'm Going and window checks as I'm Here: the event needs a check-in area (it sets when the
   window opens), and the request is accepted only while the window is open.
3. It stores **one `event_attendance` row** with `method = 'manual'`, `status = 'pending'`, the
   typed name, class year and reason, and no location data. The typed **email** lives in the
   separate `event_manual_check_ins` table (RLS: the member and University Admins only). The host
   sees the name and class year, flagged as entered by hand and unverified, never the email.
4. University Admins get a notification and review it in **Profile → Review manual
   check-ins** (typed name, year, email, the account's email, the reason). **Approve** →
   `verified` (the method stays `manual`, so it is always distinguishable). **Reject**
   (reason required, shared with the member) → `revoked`; the member can't resubmit.
   Only University Admins can do either, in the database (hosts, other staff and members are refused).
5. The host sees pending requests flagged "Pending: manual" in **View attendance**; they
   count as attended only once approved.
6. If a pending member later gets a good GPS check-in, it upgrades their pending row in place.
7. **Audited and rate-limited:** `attendance.manual_requested|manual_approved|manual_rejected|revoked`
   are in the audit log. Limits: **3 manual requests per member per day** and 10 form
   submissions per hour (failed validation counts), separate from the I'm Here tries.

## What hosts and admins see

| Who                                      | What                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event host (or `events.manage_any`)      | Event page → **Check-in** card → **Set / Edit check-in area**: stand at the venue and use your current location as the centre, pick a radius (**50 default**, 100/200/400 m) and when it opens (at the start, or 15/30/60 min before). "Check on map" opens the pin in Maps. Remove turns I'm Here off (existing check-ins stay). Hosts can't check anyone in or remove a check-in. |
| Host with `attendance.view_own_events`   | **View attendance**: who checked in, when, how (GPS, automatic or manual), distance and GPS accuracy, versus the going count. Manual requests show as pending until a University Admin approves.                                                                                                                                                                                    |
| Anyone with `attendance.view_university` | Same list for any event at the university (University Admins by default; can be granted to Faculty/Staff).                                                                                                                                                                                                                                                                          |
| University Admin                         | **Remove check-in…** with a reason (shared with the member); **Review manual check-ins**. Audited; the member can't redo a removed or rejected check-in.                                                                                                                                                                                                                            |

## Rules (enforced in the database)

- `public.check_in(event, lat, lon, accuracy_m, mocked, source)` is the only way to create a
  GPS attendance (no client insert/update/delete grants). It checks, in order: attempt limits;
  already checked in / removed; `attendance.check_in` permission; audience (can they see
  this event); event published (not cancelled); I'm Going; a check-in area exists; the window
  (`starts_at − opens_minutes_before` until `ends_at`); a valid fix; not a simulated location;
  accuracy ≤ **30 m**; distance ≤ radius (haversine). It returns an outcome instead of
  raising so every attempt is logged.
- **Attempt limits:** 10 tries per event per 10 minutes and 30 per member per hour.
- **Anti-abuse:** one record per member per event; the server, not the app, decides; mocked
  locations are refused (`mocked` from Android's mock-provider flag and iOS's
  `isSimulatedBySoftware`); poor fixes are refused; only University Admins can void.
- **Location privacy:** no member coordinates are stored. Attendance keeps the distance from
  the centre, the reported accuracy and the radius in force (the "location-verification
  information" in §22). The private attempt log keeps outcome/distance/accuracy only and is
  purged after 30 days by the minute job. Foreground location is read on the event page while
  the window is open and on the verification screen. Background location is used only if
  the member turns on Automatic check-in.
- **Visibility (RLS):** your own records (`attendance.view_own`); hosts for their events
  (`attendance.view_own_events`); university-wide (`attendance.view_university`). Other
  universities see nothing. Check-in areas are readable by anyone who can see the event
  (it's the venue) and writable by the event's hosts; the university and editor are
  stamped by the server; every change is audit logged (`event.check_in_area_set|changed|removed`,
  `attendance.revoked`, `attendance.manual_*`).
- pg_cron job `get-active-check-in-open` runs `private.send_check_in_open_notices()` every
  minute (ledger `private.check_in_open_deliveries`, one notice per member per start time,
  only within 30 minutes of the window opening).

## Platform notes and what the emulator can verify

- `expo-location` + `expo-task-manager`. `src/entry.ts` is the app entry so the geofencing
  task is registered at module scope even when the OS starts the app in the background.
  iOS: `NSLocationWhenInUseUsageDescription`, `NSLocationAlwaysAndWhenInUseUsageDescription`
  and `NSLocationAlwaysUsageDescription` (plain wording, "optional"). Android:
  `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION` / `ACCESS_BACKGROUND_LOCATION`; no
  foreground service. This needs a new native build (dev client / EAS) because it adds a
  native module and permissions.
- If iOS "Precise Location" is off, fixes are ~1–3 km and the server answers "GPS signal too
  weak"; the message tells members to turn Precise Location on.
- **Verified by automated tests:** every server rule (database tests and DEV end-to-end),
  the arrival handler end-to-end in Jest (permission checks, retry, final answers, stops
  watching), region building (100 m floor, 20 cap), turning the feature on/off, and every
  screen. **Not verifiable on the emulator:** the phone's operating system actually firing a
  geofence entry when a real person walks into an area, the "Always" system prompt wording
  on iOS, and battery/OS throttling. Those need a real iPhone and Android phone at a real
  venue. The Android emulator can inject a location, but the development emulator we use
  (API 24, software-emulated) has no separate "Always" prompt and unreliable geofencing.

## Testing

- Database: `supabase/tests/attendance_test.sql` (inside / outside / edge of the 50 m radius,
  ±30 m accuracy, mock location, window, cancelled/ended, alumni and Active Alum
  allowed for school events only, manual check-in validation/rate limits/approve/reject/upgrade,
  admin-only removal and review, RLS visibility, grants, attempt limits, notices, retention,
  cascades, account deletion) and `events_test.sql` (address and description required to publish).
  Run all with `PGHOST=/tmp PGPORT=54329 PGUSER=postgres supabase/tests/run-local.sh`.
- App: `src/features/attendance/__tests__/{geo,background,manual-form}.test.ts` and
  `src/__tests__/attendance.test.tsx` (expo-location, task manager and secure store mocked:
  inside, outside, poor GPS, permission states, server refusal, alumni, pending/removed,
  Always upgrade on/off/refused, manual form and review, host area setup and list,
  admin voiding, history, location on the event page) plus `events` tests for the required
  address and description.
- DEV end-to-end: run the setup block of `scripts/e2e-dev-phase4.sql`, then
  `node --env-file=.env scripts/e2e-dev-phase5.mjs`, then its teardown block.

## Not built (by decision)

- Campus-wide geofences (The Yard, safety): a later phase.
- Map pin picker or address → coordinates (needs a maps/geocoding service and key): hosts use
  their current location at the venue.
- Lock-screen push for "You're checked in": Phase 12 (in-app notification now).
