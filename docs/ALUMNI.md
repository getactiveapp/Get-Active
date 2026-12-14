# Alumni and Active Alum (Phase 11)

Spec: §8, §13, §14, §42, §43, §45, §52, §54, §60. Migrations `20261207004600`-`20261207004900`.

## Who is who

- **Alumni** (`account_type = 'alumni'`): signs up with any email and a graduation year, verified by a
  University Admin (Verify accounts). Sees school events, posts, organizations and Yard listings only
  (Phase 9 rule kept), can RSVP, check in, use HYPE MAN, The Yard and Next Door.
- **Active Alum** (`account_type = 'active_alum'`): an Alumni with a current membership. Gets the Active
  Alum creator tools from earlier phases (school events, posts). The account type is **not** set by the
  app: it follows `public.alumni_memberships` (see below).

## Data

| Table / function                                 | What it does                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `alumni_profiles`                                | Degree, major, current city, industry (fixed list), employer, position, `show_in_network` (default off). Owner-written; admins read. |
| `alumni_network(search, class_year, industry)`   | Opted-in, verified Alumni / Active Alum at the caller's school. Callers: Alumni, Active Alum, University Admin. Blocks respected.    |
| `alumni_memberships`                             | Source `complimentary` / `stripe` / `app_store` / `google_play`, status, start / end. Clients read their own; no client writes.      |
| `admin_set_active_alum(user, active, ends, why)` | University Admin (`users.manage`) grants or ends a complimentary membership. Reason required, never self, can't end paid ones.       |
| `private.sync_active_alum` + trigger             | Moves the account between `alumni` and `active_alum` when memberships change; audit row + Account notice.                            |
| pg_cron `get-active-alumni-memberships`          | `7 * * * *`: expires memberships past their end date and moves the account back to Alumni.                                           |
| `events.alumni_event`, `reunion_class_year`      | School events only (admin, Faculty, Staff, Active Alum hosts); reunion year can't be in the future.                                  |
| `alumni_hub()`                                   | Everything the Alumni hub shows in one call (profile state, network size, classmates, membership, upcoming alumni events).           |
| `alumni_engagement_analytics(days)`              | `analytics.view_university`. Totals only; class decades with fewer than 5 people are grouped.                                        |
| `admin_alumni_memberships(include_ended)`        | `users.manage`. Membership list for the admin Alumni screen.                                                                         |

## Screens

- `/alumni` Alumni hub (Profile > "Alumni hub" for Alumni and Active Alum).
- `/alumni/profile` alumni profile editor and the network opt-in switch.
- `/alumni/network` Alumni Network: search, class year and industry filters, paged.
- `/alumni/active-alum` Active Alum status, benefits and membership history. Paid sign-up is not built
  yet; the screen says so and has no buy button.
- `/admin/alumni` (Dashboard > Manage > "Alumni") engagement analytics and memberships.
- Admin member page: "Active Alum" card (grant: no end date / 6 months / 1 year, or end; reason prompt).
- Event form: "Alumni event" switch and reunion class year (school hosts only); badge on the event page.

## Not built yet

Paid Active Alum sign-up (Stripe or App Store / Google Play in-app purchase). The table already accepts
those sources (with a provider reference), so a verified webhook / receipt check can write memberships
later without schema changes. No messaging or following between alumni (by design).

## Tests

`supabase/tests/alumni_test.sql` (75 checks, in `run-local.sh`), `src/features/alumni/__tests__`,
`src/__tests__/alumni.test.tsx`, DEV e2e `scripts/e2e-dev-phase11.mjs` (50 checks).
