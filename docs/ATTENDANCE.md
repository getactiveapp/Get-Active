# Attendance: I'm Going → I'm Here (Phase 5)

Spec §20 (I'm Going → I'm Here), §21 (geofencing), §22 (attendance), §32 (attendance
notifications), §31/§56 (attendance manipulation). Migrations
`20261207001900_attendance.sql`, `20261207002000_attendance_policy_tuning.sql` and
`20261207002100_check_in_area_cascade_fix.sql`. **DEV only until approved for PROD.**

## What members see

| Where                                        | What                                                                                                                                                                                                                             |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event page, not going                        | "I'm Here" card: tap I'm Going first.                                                                                                                                                                                            |
| Event page, going, before the window         | When I'm Here opens (e.g. 15 minutes before the start) and how close you need to be.                                                                                                                                             |
| Event page, window open                      | Asks for location (foreground, "While Using the App") with a plain explanation, or points to Settings if it was denied. Then shows live distance; the **I'm Here** button turns on only inside the area with a precise fix.      |
| Verification screen (`/events/[id]/here`)    | Takes one fresh high-accuracy fix, sends it to the database, and shows the result: checked in (with time) or the reason (too far, GPS too weak, simulated location, too many tries, not open, ended…). Try again where it helps. |
| Event page, checked in                       | "You're here ✓ Checked in at 7:04 PM". "Can't go anymore" is hidden.                                                                                                                                                             |
| Profile → Attendance history (`/attendance`) | Your verified (and any removed) check-ins, newest first.                                                                                                                                                                         |
| Notifications (category _Attendance_)        | "I'm Here is open: …" when the window opens (once, if you're going and not checked in) and "You're checked in: …". Members can turn these off in Notification settings.                                                          |

## What hosts and admins see

| Who                                      | What                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event host (or `events.manage_any`)      | Event page → **Check-in** card → **Set / Edit check-in area**: stand at the venue and use your current location as the centre, pick a radius (50/100/200/400 m) and when it opens (at the start, or 15/30/60 min before). "Check on map" opens the pin in Maps. Remove turns I'm Here off (existing check-ins stay). |
| Host with `attendance.view_own_events`   | **View attendance**: who checked in, when, distance from the centre and GPS accuracy, versus the going count.                                                                                                                                                                                                        |
| Anyone with `attendance.view_university` | Same list for any event at the university (University Admins by default; can be granted to Faculty/Staff).                                                                                                                                                                                                           |
| University Admin                         | **Remove check-in…** with a reason (shared with the member). Audited; the member can't redo it.                                                                                                                                                                                                                      |

## Rules (enforced in the database)

- `public.check_in(event, lat, lon, accuracy_m, mocked)` is the only way to create
  attendance (no client insert/update/delete grants). It checks, in order: attempt limits;
  already checked in / removed; `attendance.check_in` permission; event published (not
  cancelled); I'm Going; a check-in area exists; the window (`starts_at − opens_minutes_before`
  until `ends_at`); a valid fix; not a simulated location; accuracy ≤ **100 m**; distance ≤
  radius (haversine). It returns an outcome instead of raising so every attempt is logged.
- **Attempt limits:** 10 tries per event per 10 minutes and 30 per member per hour.
- **Anti-abuse:** one record per member per event; the server, not the app, decides; mocked
  locations are refused (`mocked` from Android's mock-provider flag and iOS's
  `isSimulatedBySoftware`); poor fixes are refused; admins can void a check-in.
- **Location privacy:** no member coordinates are stored. Attendance keeps the distance from
  the centre, the reported accuracy and the radius in force (the "location-verification
  information" in §22). The private attempt log keeps outcome/distance/accuracy only and is
  purged after 30 days by the minute job. Location is read only in the foreground, on the
  event page while the window is open and on the verification screen. No background
  location permission is requested on either platform.
- **Visibility (RLS):** your own records (`attendance.view_own`); hosts for their events
  (`attendance.view_own_events`); university-wide (`attendance.view_university`). Other
  universities see nothing. Check-in areas are readable by anyone who can see the event
  (it's the venue) and writable by the event's hosts; the university and editor are
  stamped by the server; every change is audit logged (`event.check_in_area_set|changed|removed`,
  `attendance.revoked`).
- **Alumni** don't hold `attendance.check_in` by default (spec §13), so they can RSVP to
  school events but don't see I'm Here. See open questions.
- pg_cron job `get-active-check-in-open` runs `private.send_check_in_open_notices()` every
  minute (ledger `private.check_in_open_deliveries`, one notice per member per start time,
  only within 30 minutes of the window opening).

## Platform notes

- `expo-location` (foreground only). iOS: `NSLocationWhenInUseUsageDescription` only. Android:
  `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`; no background location or foreground
  service. This needs a new native build (dev client / EAS) because it adds a native module.
- If iOS "Precise Location" is off, fixes are ~1–3 km and the server answers "GPS signal too
  weak"; the message tells members to turn Precise Location on.

## Testing

- Database: `supabase/tests/attendance_test.sql` (inside / outside / edge of radius, poor
  GPS, mock location, window, cancelled/ended, permissions, alumni, other universities,
  RLS visibility, grants, voiding, attempt limits, notices, retention, cascades, account
  deletion). Run all with `PGHOST=/tmp PGPORT=54329 PGUSER=postgres supabase/tests/run-local.sh`.
- App: `src/features/attendance/__tests__/geo.test.ts` and `src/__tests__/attendance.test.tsx`
  (expo-location mocked: inside, outside, poor GPS, permission undetermined/denied,
  server refusal, not going, not open yet, checked in, alumni, host area setup, host list,
  admin voiding, history).
- DEV end-to-end: run the setup block of `scripts/e2e-dev-phase4.sql`, then
  `node --env-file=.env scripts/e2e-dev-phase5.mjs`, then its teardown block.
- Background and app-closed geofencing from the spec's test list aren't applicable to this
  build: I'm Here is foreground-only by design (see open questions).

## Open questions for Jalen

1. Background / app-closed geofencing (auto “you’ve arrived” alerts) needs “Always” location permission. Spec §56 lists Background and App closed. Is foreground-only OK for Phase 5, or should those come later?
2. Should Alumni / Active Alum be able to check in? Spec §13 doesn’t mention I’m Here for Alumni, and Active Alum’s §14 only mentions tracking attendance for _their_ events. Today they can RSVP to school events but don’t get I’m Here.
3. Defaults: radius 100 m, opens 15 min before, closes at the end, accuracy ≤ 100 m, 10 tries per event per 10 minutes / 30 per hour. OK?
4. Manual host check-in for a member whose phone has no GPS? Not built.
5. Should hosts (not only University Admins) be able to remove a check-in?
6. Campus-wide geofences (university boundaries) for The Yard and safety are for later phases. Confirm they’re out of scope now.
7. A map pin picker or address → coordinates would need a maps/geocoding service (an API key). Not built; hosts use their current location at the venue instead.
