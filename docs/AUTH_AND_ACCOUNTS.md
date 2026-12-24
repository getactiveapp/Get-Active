# Authentication & Accounts (Phase 2)

Spec §9-§15 (account types), §47 (account creation, login, password recovery, email
verification, university verification, secure sessions, RBAC, input validation, rate
limiting) and §55 (account deletion for the App Store / Google Play).

Everything that decides who someone is runs in Postgres. The app repeats the checks
only to show clear messages before a request is sent.

## Launch university

**Central State University**, Wilberforce, OH (`slug = central-state`), is inserted by
migration `20261207000600`, so every environment (DEV now, PROD once Phase 2 is approved)
has the same real row. `supabase/seed.sql` no longer inserts it.

## Email rules (`public.university_email_rules`)

One row per university, account type and domain. `required_local_suffix` says what the
part before `@` must end with. A rule without a suffix rejects any local part that ends
with a suffix another rule uses on the same domain, so a student address can never pass
as an employee one.

| Account type | Central State rule                     | Example                     |
| ------------ | -------------------------------------- | --------------------------- |
| Student      | `@centralstate.edu`, local ends `.csu` | `jdoe.csu@centralstate.edu` |
| Faculty      | `@centralstate.edu`, not `.csu`        | `jdoe@centralstate.edu`     |
| Staff        | `@centralstate.edu`, not `.csu`        | `jdoe@centralstate.edu`     |
| Alumni       | any email                              | `me@gmail.com`              |

Matching is case-insensitive and exact on the domain (no subdomains, no look-alikes).
Rules are public (`anon` can read them) so the sign-up screen can show the example.
University Admins with `university.manage_settings` can edit their university's rules.

## How each account type is verified

| Type          | Sign-up                                                  | Becomes `verified` when                                                                   |
| ------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Student       | Student address required (backend refuses anything else) | Supabase Auth confirms the email (link or code). Automatic.                               |
| Faculty       | Employee address + job title required                    | Email confirmed → `pending` → a University Admin approves in **Verify accounts**.         |
| Staff         | Employee address + job title required                    | Same as Faculty.                                                                          |
| Alumni        | Any email + graduation year required                     | Email confirmed → `pending` → a University Admin approves.                                |
| Active Member | Not selectable. A verified Student applies in the app    | A reviewer with `applications.review_active_member` approves; type becomes Active Member. |
| Active Alum   | Not selectable                                           | Needs a verified paid subscription (Stripe, a later phase). No path grants it yet.        |

Enforcement:

- `private.handle_new_user()` (trigger on `auth.users` insert) refuses the sign-up, so no
  Auth user is created, if the account type isn't one of the four, the university is
  missing or inactive, the name is missing, the email doesn't match the rule, a
  Faculty/Staff job title is missing, or an Alumni graduation year is missing.
- `private.evaluate_affiliation()` runs on every change to `auth.users.email` or
  `email_confirmed_at`. If a Student or Faculty/Staff email stops matching the rule, the
  account drops back to `unverified`. Rejections are never reset by an email change.
- Permissions still apply only to `verified` profiles (Phase 1), so pending accounts can
  sign in but see only the account status screen.
- `public.review_affiliation()` lets holders of `users.manage` (University Admins)
  approve or decline pending Faculty, Staff and Alumni at their own university. It blocks
  self-review, needs a note to decline (the app enforces this; the note is shown to the
  user), and writes an audit record.
- `public.list_pending_affiliations()` / `public.list_pending_active_member_applications()`
  return the review queues, including the account email (profiles never expose email).
- `public.delete_my_account()` deletes the caller's Auth user. Profile, applications,
  grants and admin rows cascade. The audit trail keeps an `account.deleted` row with the
  actor cleared.

## App flows

| Screen                     | What it does                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| Welcome                    | Create account / Sign in                                                                          |
| Sign up                    | Choose Student, Faculty, Staff or Alumni → form with live rule hint → server pre-check → `signUp` |
| Confirm email              | 6-digit code entry, resend with 60 s cooldown; the email link also works                          |
| Sign in                    | Email + password; unconfirmed accounts get a shortcut to the code screen                          |
| Forgot password            | Sends reset email; accepts the code or the link                                                   |
| `auth-callback`            | Deep-link landing for email links (PKCE `code`, or `token_hash`), shows link errors               |
| Set a new password         | Shown alone after a recovery link/code; also "Change password" from Profile                       |
| Account status             | Signed in but not verified: explains pending / declined / unverified, re-checks on app focus      |
| Profile                    | Details, Edit profile, Active Member, admin review entries (permission-gated), sign out, delete   |
| Edit profile               | Name, username, bio, job title (Faculty/Staff), graduation year                                   |
| Active Member              | Apply, see status and reviewer notes, withdraw a pending application                              |
| Verify accounts            | University Admin queue for Faculty / Staff / Alumni                                               |
| Active Member applications | Reviewer queue (approve / decline with note)                                                      |

Routing (`resolveAccess` in `src/features/auth/access.ts`) is: signed out → auth screens;
recovery session → new-password screen only; signed in but not verified → account status;
verified → tabs. Route guards are UX only; the database is the security boundary.

## Defaults chosen (spec leaves these open)

1. **Faculty and Staff need admin approval** even with a confirmed `@centralstate.edu`
   address. The domain can't tell faculty from staff (or from a department mailbox), and
   Faculty get university-wide analytics.
2. **Alumni are verified by a University Admin.** Graduates usually lose campus email, so
   there's no automatic signal. Graduation year is required.
3. **Only Students can apply for Active Member.** Approval replaces the account type, so
   Faculty/Staff would lose their own permissions; Alumni have Active Alum. Migration
   `20261207000800` narrows the Phase 1 policy accordingly.
4. **Active Alum can't be granted yet.** It needs verified subscription state (§14, §52).
5. **Changing to a non-matching email removes Student/Faculty/Staff verification.**
6. **One university is pre-selected** while Central State is the only active one.
7. **Passwords:** at least 10 characters with upper, lower and a digit (Phase 1 config),
   checked by the app and by Supabase Auth.
8. **Rate limiting:** Supabase Auth's built-in limits (sign-in/sign-up per IP, email
   sends per hour) plus a 60 s resend cooldown in the app and `max_frequency = 60s`.
9. **First University Admin** is created by the service role / SQL editor (there's no one
   to approve them). See "Bootstrap" below.
10. **Email + password only.** The spec doesn't ask for Apple or Google sign-in. If added
    later, Apple requires Sign in with Apple whenever another third-party login is offered.

## Bootstrap the first University Admin (DEV)

After the person signs up and confirms their email, in the SQL editor:

```sql
update public.profiles set verification_status = 'verified', verified_at = now()
where id = (select id from auth.users where email = 'dean@centralstate.edu');
insert into public.university_admins (university_id, user_id)
select u.id, p.id from public.universities u, public.profiles p
where u.slug = 'central-state'
  and p.id = (select id from auth.users where email = 'dean@centralstate.edu');
```

## Supabase project settings the app needs (Dashboard → Authentication)

These are project settings, not migrations, so they aren't applied by `db push`:

- **URL configuration:** Site URL `getactive-dev://` (DEV) / `getactive://` (PROD), and
  redirect URLs `getactive-dev://**`, `getactive-preview://**`, `getactive://**`.
- **Email provider:** "Confirm email" on, password minimum 10 with lower/upper/digits.
- **Email templates:** paste `supabase/templates/*.html` so emails contain the code as
  well as the link.
- **Custom SMTP (before real users):** the built-in sender is limited to a few emails per
  hour and only for testing. Production needs an SMTP provider with: host, port (587 /
  465), username, password or API key, a sender address on a domain you control (for
  example `no-reply@getactive.app`), and that domain's SPF, DKIM (and ideally DMARC) DNS
  records. Then raise the email rate limit in Authentication → Rate Limits.

## Owner role (founders)

Founders who are no longer students and do not use a school employee email can hold the
platform-level **Owner** role (`public.app_owners`, `app_role = 'owner'`).

- **Sign-up:** A founder signs up with their own email (for example as **Alumni**) and confirms
  their email address. Users can never grant themselves Owner.
- **Bootstrap assignment (operator / SQL Editor only):**
  ```sql
  select private.grant_app_owner_by_email('founder@example.com', 'Founder owner assignment');
  ```
  This automatically verifies the founder's profile (even if pending as Alumni), grants all
  permissions and University Admin capabilities across the app, and writes an audit record.
- **Full feature & admin access:** Owners hold every permission in the catalog, can use Friend
  Finder, Next Door, The Yard, Alumni Hub/Network, Organizations, Analytics, Audit Log, and all
  University Admin queues regardless of their `account_type`, and can add any verified member as
  a University Admin or remove any University Admin (even the last one).
- **Adding co-founders in-app:** Once an Owner is active, they can grant or revoke the Owner role
  for another confirmed member in **Dashboard → Members & roles** (audited via
  `owner_set_app_owner`). Owners cannot grant Owner to themselves, and the last remaining Owner
  cannot step down or be removed from the app.
- **Revoking via SQL:**
  ```sql
  select private.revoke_app_owner_by_email('founder@example.com', 'Reason for removal');
  ```
