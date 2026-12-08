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
| Active Members                                  | Everything students can, plus post as themselves or their organization.                                                                         |
| Faculty, Staff                                  | Post, like, share, report, block. See Next Door. **No Friend Finder.**                                                                          |
| Active Alum                                     | Post (school posts), like, share, report, block. See Next Door (school events). **No Friend Finder.**                                           |
| Alumni                                          | See and like **school posts only**. See Next Door (school events). **No Friend Finder.** Can't post.                                            |
| University Admin (moderators: `posts.moderate`) | Everything above, plus the report queue: remove a post (note required, author is told), mark a member report resolved (note required), dismiss. |

## Screens

| Route                                          | What it does                                                                                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Social** tab                                 | Three sections: **Feed**, **Next Door**, **Friend Finder**. The Feed has scopes: For you, Latest, School, Organizations. Posters get a New post button.                                                                   |
| Post card (feed, post detail, Home)            | Like (count), Share (count), "…" menu: Hide from my feed, Report post, Report author, Block author (Android bottom sheet).                                                                                                |
| `posts/[id]`                                   | Post detail with the same actions.                                                                                                                                                                                        |
| `posts/[id]/share`                             | Share with Friend Finder connections (multi-select). The phone's share sheet is the outside-the-app option.                                                                                                               |
| `report`                                       | Reason (spam, harassment, hate speech, violence, sexual content, self-harm, false information, impersonation, other) and optional details. For posts or members.                                                          |
| Social → **Next Door**                         | "Nearby Universities" list with a filter: **All schools** (default) or **10, 25, 50, 100 miles**. Each school shows its distance and upcoming event count for that filter.                                                |
| `next-door/[id]`                               | A neighboring university and its upcoming events (shared Get Active events + admin listings).                                                                                                                             |
| `next-door/events/[id]`                        | Next Door event details: **Like** (count only), **View on map**, and a red "This is an external event from …" banner for admin listings.                                                                                  |
| `next-door/manage`, `…/school`, `…/listing(s)` | University Admins: add, edit and remove nearby schools and their external event listings ("Manage nearby schools" in the Next Door list).                                                                                 |
| Social → **Friend Finder** (Discover)          | Swipe deck, one card at a time: big photo (or initials), name with verified badge, major, class year, school, interests, "Going to …" tag. Swipe or tap X to pass, heart to like. "N new" pill = people not answered yet. |
| View Profile (on a card)                       | Details sheet: intro, **Ask me about…**, interests, shared events; report and block.                                                                                                                                      |
| Match screen                                   | Shown when both liked each other: **Invite to an event** or keep swiping.                                                                                                                                                 |
| `friend-finder` (matches)                      | Your matches (private) with **Invite to an event**; no direct messaging.                                                                                                                                                  |
| `friend-finder/invite`                         | Pick one of your upcoming events to invite a match to (in-app notification).                                                                                                                                              |
| `friend-finder/settings` (Profile)             | Turn Friend Finder on/off, show class year, show shared events, short intro (≤ 140).                                                                                                                                      |
| `blocked-members` (Profile)                    | People you blocked, with Unblock.                                                                                                                                                                                         |
| `review-reports` (Profile → Review reports)    | Moderators: open reports grouped by post or member, reporter names hidden, Remove post / Mark resolved / Dismiss.                                                                                                         |
| Home                                           | **Campus activity**: the top of the campus feed.                                                                                                                                                                          |
| Search                                         | Includes posts, with the same visibility rules.                                                                                                                                                                           |

## Rules (migrations `2900`, `3000`, `3100`, `3200`, `3300`)

### Campus feed (`campus_feed`)

- Scopes: `for_you`, `latest`, `school`, `organizations`. Any other scope (for example
  "following" or the retired `next_door`) is rejected.
- Only your own university. Posts you hid, posts from people blocked either way, and posts under
  review (except for the author and moderators) are left out.
- **For you** ranks by: events you're going to, posts from your school, your interests, recency
  and campus engagement (likes and shares). Each card shows why it's there ("You're going",
  "Matches your interests", "From your school", "Happening this week").
- Alumni see school posts only (posts by University Admin, Faculty, Staff, Active Alum or a
  school organization).

### Next Door (redesign, `3200`)

Jalen's prototype (2026-12-08): Next Door is for **discovering events at neighboring
universities**, not a community post board.

- `nearby_universities`: the neighboring schools shown in Next Door, with city, coordinates and
  website. University Admins (`university.manage_settings`) add, edit and remove them. A neighbor
  can be linked to another Get Active university. **Wilberforce University** (0.6 miles from
  Central State) is seeded as reference data.
- Each campus has coordinates. There is no per-campus radius any more (`3400` drops it): **the viewer's filter decides**.
- **Where events come from** (never invented):
  1. **Shared Get Active events**: a host turns on **Share with other campuses** on the event
     form (off by default; column `events.share_with_other_campuses`). A shared event can reach
     **every** Get Active campus; the viewer's filter decides what shows. Visitors can see and
     like it; RSVPs stay with the host's school.
  2. **External listings**: a University Admin posts an event for a neighbor that isn't on Get
     Active yet (`external_events`), with an **https** source link. Admins can edit, cancel or
     delete a listing; a cancelled listing leaves Next Door and can't be restored.
- Only upcoming, published/uncancelled events are listed. The event count per school comes from
  the database.
- **Likes on Next Door events** (`event_likes`): one per member, counts only.
- **Who sees Next Door**: members with `community.next_door`: Students, Active Members, Faculty,
  Staff, **Alumni and Active Alum** (since `3400`) and admins. Alumni and Active Alum follow the
  same alumni rule as everywhere else: they see events **hosted by the school** (Admin, Faculty,
  Staff, Active Alum), not Active Member / student organization events. Admin-posted external
  listings are school content, so they see those too.
- **The filter (`3400`)**: `next_door_universities(p_radius_miles)` and
  `next_door_events(…, p_radius_miles)` take `null` (= All schools, the default) or a whole number
  of miles from 1 to 500 (the app offers 10, 25, 50, 100). Distance and event counts respect it;
  a school without coordinates shows only under All schools. The radius is a view filter, not an
  access rule. The list is the schools an admin added by hand **plus every other active Get Active
  campus** (so "All schools" really is all of them).
- **Old Next Door post topic retired**: the `next_door_topic` column, its enum and the feed scope
  are dropped; those posts are now regular posts in the campus feed.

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
- **Friend Finder is for Students and Active Members only** (`3400`). Faculty, Staff, Alumni and
  Active Alum don't see it and the database refuses them (settings, deck, likes, matches,
  invites), even with an admin role or an individual grant. **University Admins** keep their admin
  and moderation access but never appear in a deck and can't be liked.
- Connections are mutual and private: never counted or shown to others. They only allow in-app
  sharing and event invites. Blocking ends the connection.

#### Final changes (`3400`, Jalen's message of 2026-12-08)

Next Door filter, Alumni on Next Door, Friend Finder for Students and Active Members only. Also:
the `community.friend_finder` permission is removed from Faculty and Staff, `community.next_door`
is added to Alumni and Active Alum (role permissions stay at 124), and leftover Friend Finder
data of other account types is removed. The 50-likes-a-day cap and "no direct messages" stay.

#### Discover redesign (`3300`)

- **Swipe deck**: `friend_finder_candidates()` returns opted-in, verified members of the same
  university in the same group, not blocked, not yet swiped and not connected.
- **Swipes** (`friend_finder_swipes`): like or pass, remembered. A like is never shown to the
  other person unless it's mutual. **Mutual likes create the private connection** (accepted).
  The 3000 request/accept flow is replaced by this. **50 likes a day** per member.
- **See people you passed on** (`friend_finder_reset_passes`) brings back passes.
- `profiles.major` (major or program) and optional **Ask me about…** line on Friend Finder
  settings, shown on the card / profile sheet.
- **"Going to …" tag** when both are going to the same upcoming event (if both show shared events).
- **Invite to an event** (`event_invites`, `invite_to_event`): after a match, invite the
  connection to one of your upcoming events; they get an in-app notification. No direct
  messaging (spec §17).
- **Empty state**: "You're all caught up" with See people you passed on and Your matches. Before
  turning Friend Finder on: "Find your people on campus".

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

- DB tests: `supabase/tests/social_test.sql` and `supabase/tests/next_door_test.sql`, run by
  `supabase/tests/run-local.sh` (all suites pass).
- DEV e2e: `scripts/e2e-dev-phase7.mjs` (55 checks, real Auth and PostgREST with the publishable
  key; setup and teardown in `scripts/e2e-dev-phase4.sql` / `scripts/e2e-dev-phase7.sql`).
- Jest: `src/__tests__/social.test.tsx`, `src/features/social/__tests__/social.test.ts`.

## Open questions (defaults in place)

1. **No comments or replies.** Spec §26 lists view, like, share, report and block, and students
   can't post. Default: no comments.
2. **Friend Finder is opt-in, mutual and private.** Default: connections only allow in-app
   sharing; no follower-style lists.
3. **Who matches with whom.** Answered (t35u): Friend Finder is for Students and Active Members
   only, together. Faculty, Staff and Alumni don't have it.
4. **3-report auto-hide.** Default: 3 open reports from different members hide a post until a
   moderator decides.
5. **Account deletion and reports.** Default (`3100`): reports about a deleted member are
   deleted with them.
6. **Alumni and Next Door.** Answered (t35u): Alumni and Active Alum can use Next Door (school
   events), not Friend Finder.
7. **Old Next Door post topic.** Default: retired; those posts are regular campus-feed posts.
8. **Daily like cap in Friend Finder.** Answered (t35u): 50 likes a day.
9. **Direct messages.** Default: none; matches can invite each other to events or share posts
   in the app. Messaging would be a later phase if wanted.
10. **Next Door radius.** Answered (t35u): viewers choose All schools (default) or 10, 25, 50 or
    100 miles; the old fixed 60-mile limit is gone.
