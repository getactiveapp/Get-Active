# Faculty, Staff and University Admin tools (Phase 10)

Spec: §10 Faculty, §11 Staff, §15 University Admin, §42 admin dashboard, §43 analytics, §44
security. Announcements (§42) are Phase 12 and not built here.

## Who sees what

Every rule below is enforced in Postgres (RLS policies, triggers and SECURITY DEFINER RPCs that
check `private.has_permission` / `private.is_university_admin`). The app only hides what the
server would refuse anyway.

| Feature                                  | Faculty | Staff        | University Admin | Others |
| ---------------------------------------- | ------- | ------------ | ---------------- | ------ |
| Dashboard tab                            | yes     | yes          | yes              | no¹    |
| Own events + own event analytics         | yes     | yes          | yes              | no     |
| University analytics (counts only)       | yes     | only a grant | yes              | no     |
| All events list (counts only)            | yes     | only a grant | yes              | no     |
| Moderation hub + queues                  | no²     | no²          | yes              | no²    |
| Members and roles, extra access          | no      | no           | yes              | no     |
| Campus settings, email rules, org limits | view    | view         | change           | no     |
| Restore a removed check-in + history     | no      | no           | yes              | no     |
| Audit log                                | no      | no           | yes              | no     |
| The Yard (use) / Yard moderation         | yes/no  | yes/no       | yes/yes          | —      |

¹ Anyone given a moderation/analytics/users permission also sees the Dashboard with just those
sections. ² Unless an admin gives that person the matching permission (for example
`applications.review_active_member`). Faculty and Staff never see Friend Finder.

## Screens (`src/app`)

- `(tabs)/dashboard.tsx` — role-aware overview from `dashboard_overview()`: Needs attention
  (queues the caller may work, `null` = not permitted), Your events, University last 30 days,
  Manage links.
- `admin/analytics.tsx` — `university_analytics(p_days ∈ 7/30/90/365)`: active members,
  weekly/monthly trends, events and attendance, student participation, popular events,
  organizations, posts and campus activity, members by type.
- `admin/moderation.tsx` — every queue the caller can work, with counts.
- `admin/members/index.tsx`, `admin/members/[id].tsx` — directory (search, filters) and one
  member: appoint/remove University Admin (step down if another admin remains), Faculty ↔ Staff,
  extra access with optional end date, remove/restore verification, Yard restriction,
  organizations and the member's audit trail.
- `admin/university.tsx` — name, city/state, time zone, campus centre (map or coordinates), Yard
  boundary, organization limits. `admin/email-rules.tsx` — add/remove sign-up email rules.
- `admin/events.tsx` — all events (upcoming/past/cancelled) with counts only.
- `admin/audit.tsx` — audit log by category, newest first, paged.
- `events/[id]/attendance.tsx` — admins can now restore a removed check-in and see corrections.

## Backend (migrations `20261207004100`–`004400`)

- **Activity** — `private.member_activity_days(user_id, university_id, day)` is written once per
  local day by `public.record_activity()` when the signed-in app comes to the foreground. Only
  the date is stored; rows older than 400 days are purged by pg_cron
  (`get-active-activity-retention`, 07:17 UTC daily). "Active members" in analytics means members
  who opened the app.
- **Analytics** — `university_analytics` returns aggregate counts only, never names, emails or
  locations. Attendance lists stay host/admin-only through the existing RLS.
- **Members and roles** — `admin_list_members`, `admin_member`, `admin_set_university_admin`,
  `admin_grant_permission` / `admin_revoke_permission` (grantable permissions only, not to
  yourself, ≤ 2 years), `admin_change_account_type` (Faculty ↔ Staff, email must fit the rule),
  `admin_set_verification`. Every call needs a 3–300 character reason, is audited and notifies the
  member. Trigger `university_admins_validate`: only verified Faculty/Staff of the same school can
  be admins and a school always keeps at least one.
- **Settings** — RLS lets `university.manage_settings` holders update `universities` and email
  rules; triggers block slug/active changes, check the time zone, require the rule example to fit
  the rule, keep at least one Student rule and audit every change.
- **Events and attendance** — `admin_event_list`, `reinstate_attendance` (University Admin,
  audited, member notified), `attendance_corrections(event)`.
- **Audit log** — `admin_audit_log(category, before_id, limit)`, `audit_log.view` only.

## Tests

- Database: `supabase/tests/admin_test.sql` (RBAC denials for every role, other-school admin and
  anon, plus every positive path). Run all suites with `supabase/tests/run-local.sh`.
- App: `src/__tests__/admin.test.tsx`, restore test in `src/__tests__/attendance.test.tsx`.
- DEV end-to-end: `scripts/e2e-dev-phase10.mjs` with `scripts/e2e-dev-phase10.sql` (setup and
  teardown), each member signed in with their own JWT.
