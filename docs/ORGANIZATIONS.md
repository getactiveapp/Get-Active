# Phase 6: Organizations / Active Members

Spec Phase 6: "Organization profiles, event creation, management, posts, analytics"
(spec §10 Active Members, §16 posting, §23 organizations, §26 posts, §32 notifications,
§33 search, §44 rate limits and secure uploads, §46 university separation).
It builds on the Phase 4 events, Phase 5 attendance and the Phase 1 permission catalog.
No new permissions were added. Dashboards are Phase 10. The feed, likes, comments,
shares and reports are Phase 7. Everything runs against the real backend, and every rule
below is enforced in Postgres (RLS, guard triggers and checked RPCs), not just in the app.

## What you can do

| Who                                                      | Can                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Everyone verified                                        | Browse and search organizations (by name, category), open profiles, see their events and posts. Organizations also show in campus Search.                                                                                                                                                                                      |
| Active Member (`organizations.manage_own`)               | Create 1 organization (configurable), edit the profile and logo, add officers, host events as the organization, post as it, see its analytics, delete it.                                                                                                                                                                      |
| Officer (Active Member, Faculty or Staff the owner adds) | Edit the profile and logo, host events and post as the organization, remove its posts, see analytics, step down. **Moderate all of the organization's events**: edit or cancel any event hosted by the organization, and see its host lists (going list) and attendance. Faculty and Staff officers are shown as **Advisors**. |
| Faculty, Staff, Active Alum                              | Personal posts (on their profile), analytics for their own events (`analytics.view_own_events`).                                                                                                                                                                                                                               |
| University Admin                                         | Everything an owner can do on any organization at their school, plus suspend (with a reason) and restore, and approve or reject organization contact details. Organizations they create are **school organizations**, which are exempt from the limits.                                                                        |
| Alumni                                                   | Only school organizations, their events and posts, and school posts (same rule as events).                                                                                                                                                                                                                                     |

## Screens

| Route                                                                   | What it does                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations` (Events tab → Organizations, Profile, Search)           | Directory: search, All / You manage, category chips, 20 per page, Create organization (if allowed).                                                                                                                                                                                                                                                     |
| `organizations/new`                                                     | Name, category, about, logo, contact (email, https website, Instagram; no phone number), all checked before saving and again by the database.                                                                                                                                                                                                           |
| `organizations/[id]`                                                    | Logo, category, about, contact (with a **Pending approval** / **Not approved** state for managers), officers (Advisors labelled), upcoming and recent events, posts (newest first, "Older posts"). Managers get a Manage card; University Admins get suspend / restore with a reason and, when contact details are pending, an approve / reject review. |
| `review-organization-contacts` (Profile → Review organization contacts) | University Admins: queue of organizations whose contact details are waiting for review, with Approve and Reject (reason required).                                                                                                                                                                                                                      |
| `organizations/[id]/edit`                                               | Edit profile and logo.                                                                                                                                                                                                                                                                                                                                  |
| `organizations/[id]/officers`                                           | Owner adds officers by @username (Active Members, Faculty or Staff) and removes them. Officers can step down. Says how many officers are allowed (the owner's effective limit).                                                                                                                                                                         |
| `organizations/[id]/analytics`                                          | Events published, upcoming, past, cancelled; registrations; verified check-ins and show-up rate for past events; pending manual check-ins; posts; per-event breakdown. Counts only. Below the numbers, **HYPE MAN tips** for the host.                                                                                                                  |
| `analytics` (Profile → Event analytics)                                 | The same numbers for events you created yourself.                                                                                                                                                                                                                                                                                                       |
| `posts/new`                                                             | Post as yourself or an organization you manage; up to 2000 characters, an optional photo and an optional link to one of its upcoming events.                                                                                                                                                                                                            |
| `posts/[id]/edit`                                                       | Edit text, change or remove the photo, remove the event link.                                                                                                                                                                                                                                                                                           |
| `events/new`                                                            | New **Hosted by** choice for organization managers: yourself or one of your organizations (Active Members default to their organization).                                                                                                                                                                                                               |
| `events/[id]`                                                           | The organizer row links to the organization.                                                                                                                                                                                                                                                                                                            |
| `members/[id]`                                                          | Shows the organizations someone runs and their personal posts.                                                                                                                                                                                                                                                                                          |

## Rules (migrations `2400` to `2800`)

### Organizations (`2500`)

- `organizations`: one university, one owner, name 2-80 characters and unique per campus
  (case and spaces ignored), a fixed category list, about (≤ 2000), optional logo. Contact
  details live in `organization_contacts` (see "Contact approval" below).
- The database sets the owner, the kind (`university` when a University Admin creates it,
  `member` otherwise) and the status. The owner, university and kind can never be changed by
  a client.
- **An approved Active Member application creates the organization** from the application's
  name, category (mapped to the list) and description. Existing approved members were
  backfilled.
- 1 organization per Active Member, up to 5 officers besides the owner; configurable (see "Limits" below).
- **Officers** can only be added through `add_organization_officer` by the owner (or a
  University Admin), and must be verified Active Members, Faculty or Staff at the same school. Direct inserts
  are blocked. Officers can step down; the owner row can't be removed.
- **Visibility**: active organizations at your school; alumni see only school
  organizations. Suspended organizations are visible only to their managers and admins.
- **Suspension**: only University Admins, with a reason. The owner is notified with the
  reason. Suspended organizations can't host or publish events or post. Suspend, restore,
  officer changes and edits or deletes by an admin go to the audit log.
- **Organization events**: `events.organization_id` can only be set by a manager of an active
  organization at the same school, when the event is created; it can't be moved later. The
  organizer name is the organization's name and follows renames. Deleting an organization
  keeps its events, with the organizer name.
- Logos: private `organization-logos` bucket, 2 MB, JPEG/PNG/WebP, path
  `<university>/<organization>/<file>`; managers write, readers need to be able to see the
  organization. The app resizes to 512 px.
- `search_campus` returns organizations (`kind = 'organization'`) before Active Members.

### Posts (`2600`)

- Only `posts.create` (Active Members, Faculty, Staff, Active Alum, admins). 30 per day.
- Organization posts need a manager of an active organization. The audience is set by the
  database: a school organization or a school host's personal post is visible to alumni;
  anything else, or a post linking an Active Member event, isn't.
- The author edits (marked "Edited"); the author, the organization's managers and
  moderators (`posts.moderate`) delete. Deletes by someone other than the author are
  audited. The linked event can be removed, not swapped.
- Photos: private `post-images` bucket, 5 MB.

### Analytics (`2700`)

`organization_analytics(org)` (managers with `analytics.view_own_events`, or admins) and
`my_event_analytics()` return counts only. No names or lists of attendees.

### Home (Jalen, 2026-12-08)

The Home carousel keeps the Featured + upcoming layout from `1800`. It shows **every
admin-featured event plus upcoming events hosted by an organization** (Active Member /
student organization events), soonest first, without repeats. Only admin-featured events
carry the "Featured" badge; organization-hosted events show the organization's name on the
card. With neither, the carousel falls back to the existing picks. The events table's RLS
applies, so Alumni and Active Alum only see school events there. There is no
"organizations you follow" section: Jalen removed following so the app doesn't become a
following-based social feed.

### HYPE MAN tips in analytics (Jalen, 2026-12-08)

HYPE MAN itself is Phase 8 and has no AI service behind it yet (its screen is a
placeholder), so the tips are **rule-based and computed in Postgres**
(`private.hype_man_analytics_tips`) from the host's own aggregate numbers. They are
returned inside `organization_analytics()` and `my_event_analytics()` as `hype_man_tips`,
after the same permission checks, so only hosts and managers who can see those analytics
get them. Each tip quotes the numbers it is based on:

| Topic         | Rule                                                                                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Events        | No published events yet → publish one.                                                                                                                                              |
| Registrations | Upcoming events: 0 going → post and share the link; under 10 per event → post with the event linked; otherwise → keep posting updates.                                              |
| Show-up rate  | Past events: under 50% → reminder the day before and an easy-to-find I'm Here spot; 50–74% → reminder to get closer to 75%; 75%+ → encouraging. No one going → encourage I'm Going. |
| Check-ins     | Manual check-ins waiting for admin review → says how many.                                                                                                                          |
| Posts         | No posts → suggests a post linking the next event; none in 30 days → post an update; otherwise → reports how many and suggests linking events.                                      |

Phase 8 added the HYPE MAN assistant (`docs/HYPE-MAN.md`) but left these tips rule-based
and unchanged. Once an AI provider is live, HYPE MAN could rewrite them from the same
aggregate numbers; the app just displays the returned tips.

### Contact approval, limits and officers (`2800`, Jalen 2026-12-08)

New additive migration (the earlier Phase 6 migrations `2400`–`2700` are unchanged).

**Contact approval.** Contact details (email, https website, Instagram; Jalen removed the phone number on 2026-12-08) moved from
`organizations` to `public.organization_contacts`, because RLS is row-level: columns on the
`organizations` row would be readable by anyone who can see the organization. Each row has a
`status` of `pending`, `approved` or `rejected`, who submitted it and who reviewed it.

- New or edited details are always `pending`. Clients can't set `approved`; only
  `review_organization_contact(org, approve, reason)` (University Admins) can. Rejecting
  needs a reason. Any edit to approved details, by a manager or an admin, goes back to pending.
- Read rule: approved details are visible to anyone who can see the organization; pending or
  rejected details only to the organization's managers (owner, officers) and admins. The
  profile shows managers a "Pending approval" or "Not approved" badge with an explanation.
- Admins review from the organization's page or the **Review organization contacts** queue
  (`list_pending_organization_contacts()`).
- Audit: `organization.contact_submitted`, `organization.contact_removed`,
  `organization.contact_approved`, `organization.contact_rejected`.
- The owner is notified of the decision ("Contact details approved" / "Contact details not
  approved" with the reason) and the notification opens the organization.
- Existing contact details were copied over as pending, so they need approval before they
  are public again.

**Limits.** `university_organization_limits` holds `max_organizations_per_active_member`
(default 1) and `max_officers_per_organization` (default 5) per university; new universities
get a row automatically. `organization_limit_overrides` holds optional per-person values for
a future paid Active Member tier. Only University Admins change either. The effective limit
is the person's override, else the university's value, else 1 / 5
(`private.organization_limits`; the app reads `my_organization_limits()` and
`organization_officer_limit(org)`). School organizations (created by a University Admin) are
exempt from both limits. No subscription is built.

**Officers and advisors.** `private.is_eligible_org_officer`: Active Members, Faculty and
Staff (and University Admins) at the same school can be officers. Students without Active
Member status and Alumni can't. Faculty and Staff officers are labelled **Advisor** in the
app (`officerRoleLabel`). The officer list RPC returns `account_type` for that.

**Officers moderate the organization's events.** Event policies (see drafts, edit, delete
drafts), registrations (the going list), geofences (check-in area) and attendance (with
`attendance.view_own_events`), plus event storage folders, now also allow a manager of the
event's organization (`private.is_org_event_manager`). So officers can edit or cancel any
event hosted by their organization, not only their own, and see its host lists and
attendance. Enforced in the database; the app shows the manage / attendance controls to
officers of the event's organization.

## Decisions (confirmed by Jalen, 2026-12-08)

1. Organizations are created by Active Members and University Admins only; one is created
   automatically on approval.
   **Limits**: 1 organization per Active Member and up to 5 officers besides the owner, stored
   as per-university settings (`university_organization_limits`) with optional per-person
   overrides (`organization_limit_overrides`) so a future paid Active Member tier can raise
   them. No subscription is built.
2. Officers must be Active Members, Faculty or Staff, added by the owner by @username. Faculty
   and Staff officers are shown as Advisors.
3. Contact details need University Admin approval before they're public (migration `2800`).
4. Alumni only see school organizations (created by a University Admin) and school posts,
   matching the Phase 4 event rule.
5. Officers moderate all of the organization's events: they can edit or cancel any event
   hosted by it and see its host lists and attendance (migration `2800`).
6. Faculty, Staff and Active Alum posts appear on their profile for now; the campus feed,
   likes, comments, shares and reports are Phase 7.
7. Deleting an organization deletes its posts but keeps its events (with the organizer name).
   Deleting the owner's account deletes their organizations.
8. Organizations are reached from the Events tab, Profile and Search. Home shows their
   events (see "Home" below), not organization profiles.

## Removed

- **Following** (Jalen, 2026-12-08): the Follow button, follower counts, the "Following"
  directory filter, the `organization_followers` table and its policies/triggers, follower
  notifications for new organization events and posts, and follower stats in analytics were
  removed from the Phase 6 migrations (`2500`–`2700`) before anything reached PROD. The
  unused `organizations` notification category value stays in the enum (Postgres can't drop
  enum values) but is no longer listed in notification settings.

## Open questions

None open. Jalen answered the four remaining questions on 2026-12-08 (see "Decisions"):
contact details need admin approval; officers moderate all of the organization's events; 1
organization per Active Member with up to 5 officers, stored as configurable limits for a
possible future paid tier (not built); Faculty and Staff can be officers as Advisors.

## Testing

- `supabase/tests/organizations_test.sql`: 92 assertions (approval → organization, creation
  rights, server-set fields, unique names, limits, officers, visibility and the alumni
  rule, organization events, rename sync,
  posts rights, audience, edit/delete and audit, suspension, analytics, logos, deletion).
- Jest: form validation and the category list mirror the migration
  (`src/features/organizations/__tests__`), posts helpers (`src/features/posts/__tests__`),
  notification routes, and screen tests in `src/__tests__/organizations.test.tsx`
  (directory, manage tools, analytics, create, Hosted by, posting rights).
- DEV end-to-end: `scripts/e2e-dev-phase6.mjs` (70 checks through the real APIs; setup
  `scripts/e2e-dev-phase4.sql` + `scripts/e2e-dev-phase6.sql`, then their teardown).
