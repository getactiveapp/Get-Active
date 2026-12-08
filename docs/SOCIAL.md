# Phase 7: Social (feed, Next Door, Friend Finder, likes, shares, reports)

Spec Phase 7: "Feed, posts, interactions, sharing, Friend Finder, Next Door" (spec §16 posting,
§17 no direct messaging, §24 Friend Finder, §25 Next Door, §26 social experience, §32
notifications, §33 search, §44 rate limits). It builds on the Phase 6 posts and organizations.

**Owner principle (Jalen, 2026-12-08): no following-based social media.** There is no follow, no
follower count and no "following" feed. The feed is a campus feed. **Alumni and Active Alum see
only school content**, the same rule as events and organizations.

Every rule below is enforced in Postgres (RLS, guard triggers and checked RPCs), not only in the
app.

## What you can do

| Who                                             | Can                                                                                                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Students                                        | See the campus feed and Next Door, like, share, hide, report and block. Use Friend Finder. **Can't post** (spec §26).                           |
| Active Members                                  | Everything students can, plus post (including to Next Door) as themselves or their organization.                                                |
| Faculty, Staff                                  | Post (including to Next Door), like, share, report, block. Friend Finder with other Faculty and Staff.                                          |
| Active Alum                                     | Post (school posts), like, share, report, block. No Next Door, no Friend Finder.                                                                |
| Alumni                                          | See and like **school posts only**. No Next Door, no Friend Finder, can't post.                                                                 |
| University Admin (moderators: `posts.moderate`) | Everything above, plus the report queue: remove a post (note required, author is told), mark a member report resolved (note required), dismiss. |

## Screens

| Route                                       | What it does                                                                                                                                                                |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Social** tab                              | Three sections: **Feed**, **Next Door**, **Friend Finder**. The Feed has scopes: For you, Latest, School, Organizations. Posters get a New post / Post to Next Door button. |
| Post card (feed, post detail, Home)         | Like (count), Share (count), "…" menu: Hide from my feed, Report post, Report author, Block author (Android bottom sheet).                                                  |
| `posts/[id]`                                | Post detail with the same actions.                                                                                                                                          |
| `posts/[id]/share`                          | Share with Friend Finder connections (multi-select). The phone's share sheet is the outside-the-app option.                                                                 |
| `report`                                    | Reason (spam, harassment, hate speech, violence, sexual content, self-harm, false information, impersonation, other) and optional details. For posts or members.            |
| `friend-finder` (Social → Friend Finder)    | Matches with shared interests, same class, shared upcoming events; Connect; Requests (accept / decline); your connections.                                                  |
| `friend-finder/settings` (Profile)          | Turn Friend Finder on/off, show class year, show shared events, short intro (≤ 140).                                                                                        |
| `blocked-members` (Profile)                 | People you blocked, with Unblock.                                                                                                                                           |
| `review-reports` (Profile → Review reports) | Moderators: open reports grouped by post or member, reporter names hidden, Remove post / Mark resolved / Dismiss.                                                           |
| Home                                        | **Campus activity**: the top of the campus feed.                                                                                                                            |
| Search                                      | Includes posts, with the same visibility rules.                                                                                                                             |

## Rules (migrations `2900`, `3000`, `3100`)

### Campus feed (`campus_feed`)

- Scopes: `for_you`, `latest`, `school`, `organizations`, `next_door`. Any other scope (for
  example "following") is rejected.
- Only your own university. Posts you hid, posts from people blocked either way, and posts under
  review (except for the author and moderators) are left out.
- **For you** ranks by: events you're going to, posts from your school, your interests, recency
  and campus engagement (likes and shares). Each card shows why it's there ("You're going",
  "Matches your interests", "From your school", "Happening this week").
- Alumni see school posts only (posts by University Admin, Faculty, Staff, Active Alum or a
  school organization).

### Next Door

- A community post is a post with a topic: discussion, recommendation, happening, community
  info, campus activity. The topic is chosen when posting and can't change.
- Only members with `community.next_door` see or post there (students, Active Members, Faculty,
  Staff, admins). Alumni and Active Alum don't.

### Likes

- One like per member per post; the database keeps the count. Nobody can list who liked a post;
  you only see your own likes and the count.
- 120 likes an hour per member.

### Sharing

- Outside the app (phone share sheet) or in the app to your **Friend Finder connections** only.
  In-app sharing sends a "shared a post" notification that opens the post; there is no message
  text and no direct messaging (spec §17).
- You can only share a post with connections who can see it.

### Friend Finder

- **Opt-in and mutual**: off by default. Only people who turned it on appear, and only to others
  who turned it on. Turning it off hides you right away.
- Matches: shared interests, same class year (if both show it), upcoming events both are going
  to (if both allow it). Shown: name, photo, these shared things, a short intro. Never email,
  phone or location.
- **Students and Active Members match with each other; Faculty and Staff with each other.**
  Alumni and Active Alum don't have Friend Finder.
- Connections are mutual (request + accept) and private: never counted or shown to others. They
  only allow in-app sharing. Blocking ends the connection. 20 requests a day.

### Reports, hides and blocks

- Members can report a post or a member (not themselves), with a reason and optional details.
  20 reports a day.
- **Hide from my feed** only affects you.
- **Block** works both ways: neither sees the other's posts, and any Friend Finder connection
  ends. The blocked member isn't told.
- **3 or more open reports from different members** put a post **under review**: hidden from
  everyone except its author and moderators until a moderator decides.
- Moderators (`review-reports`): **Remove post** (deletes it, note required, author notified),
  **Mark resolved** for member reports (note required), **Dismiss** (the post comes back if it
  was under review). Every decision is audited.
- If an author deletes their own reported post, its open reports close.

### Account deletion fix (`3100`)

Deleting an account whose posts had open reports failed (the trigger that closes those reports
tried to update a report pointing to the profile being deleted). Reports about a deleted member
are now removed, matching the `ON DELETE CASCADE` on `content_reports.reported_user_id`. Covered
by a DB test.

## Testing

- DB tests: `supabase/tests/social_test.sql`, run by `supabase/tests/run-local.sh` (all suites pass).
- DEV e2e: `scripts/e2e-dev-phase7.mjs` (39 checks, real Auth and PostgREST with the publishable
  key; setup and teardown in `scripts/e2e-dev-phase4.sql` / `scripts/e2e-dev-phase7.sql`).
- Jest: `src/__tests__/social.test.tsx`, `src/features/social/__tests__/social.test.ts`.

## Open questions (defaults in place)

1. **No comments or replies.** Spec §26 lists view, like, share, report and block, and students
   can't post. Default: no comments.
2. **Friend Finder is opt-in, mutual and private.** Default: connections only allow in-app
   sharing; no follower-style lists.
3. **Who matches with whom.** Default: students and Active Members together; Faculty and Staff
   together; alumni none.
4. **3-report auto-hide.** Default: 3 open reports from different members hide a post until a
   moderator decides.
5. **Account deletion and reports.** Default (`3100`): reports about a deleted member are
   deleted with them.
