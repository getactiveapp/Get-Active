# The Yard (Phase 9)

The Yard is the campus marketplace (spec §34–41). Verified members buy, sell, trade, give away
and auction **items and services** with people at their own university.

**No payments in the app.** Prices are listed prices. Buyers and sellers pay and hand over items
in person, ideally at a safe campus meetup spot. Get Active never takes, holds or processes money,
and the UI says so on The Yard home, the listing form, listings and meetup pages. Yard
monetization (featured listings, fees) is future work only (§54) and nothing for it is built.

**No direct messages (§17).** Buyers send structured offers. Only a trade offer carries text: one
screened line (3–280 characters). Sellers answer by accepting with a safe spot and a time, or by
declining. No contact details are shared.

## Who can do what

|                                        | Browse               | List / offer / bid | Moderate            |
| -------------------------------------- | -------------------- | ------------------ | ------------------- |
| Student, Active Member, Faculty, Staff | ✓ (`yard.view`)      | ✓ (`yard.list`)    |                     |
| Alumni, Active Alum                    | school listings only | ✓                  |                     |
| University Admin                       | ✓                    | ✓                  | ✓ (`yard.moderate`) |

Enforced in Postgres (RLS + `SECURITY DEFINER` RPCs). The app only hides buttons. No new
permissions were added (still 30 permissions, 124 role permissions).

**Alumni rule (decided):** Alumni and Active Alum see only **school** listings, from University
Admins, Faculty, Staff and Active Alum (stamped as `seller_kind = 'school'` when the listing is
created, like `events.host_kind`). Listings by students, Active Members and Alumni are "member"
listings: everyone else at the university sees them, alumni don't. The same rule applies to
search.

Blocked members (Phase 7 blocks) don't see each other's listings. Restricted sellers' listings
are hidden while the restriction lasts.

## Listing flow (§37)

1. **Draft:** kind (item / service), exchange type, category, title, description, condition
   (items), price / trade wish / opening bid, service details, up to 4 photos (items need at
   least 1), optional safe meetup spot. Drafts are private.
2. **Submit** (`yard-submit` Edge Function, user JWT):
   - `yard_submit_listing` runs as the seller: permission, restriction, rate limit and the
     **database text screen** (`private.yard_screen`). Normalization defeats spacing, leetspeak,
     repeated letters and emojis (🍃 💊 🔫 …). Allow phrases ("weed eater", "massage gun", "glue
     gun", …) avoid false positives. Clearly prohibited text is rejected right away.
   - **OpenAI moderation** (`omni-moderation-latest`, free) on the text and every photo.
   - **Meaning classifier** (chat model, the HYPE MAN OpenAI key/model on DEV, or
     `YARD_MODERATION_API_KEY` / `YARD_MODERATION_MODEL`) reads the listing and its first photo
     against The Yard rules. It catches coded wording and goods described without banned words
     (e.g. "my roommate's MacBook, he doesn't know I'm selling it"). Listing text is passed as
     data; instructions inside it are ignored.
   - `yard_finish_screening` (service role only) records the result.
3. **Outcome (§39):**
   - low risk → **published**
   - uncertain (text screen, moderation flag or classifier) → **held for a University Admin**
   - clearly prohibited → **rejected** with an explanation, a strike, and **one appeal**
   - checks unavailable (no key, provider down) → **held for a person**, never auto-published

Editing a live listing (content or photos) takes it back to draft; it has to pass the checks
again. Listings with bids or open offers can't be edited.

## Exchanges

| Type                     | Buyer action                       | Seller action                                 |
| ------------------------ | ---------------------------------- | --------------------------------------------- |
| For sale                 | Request to buy at the listed price | Accept with a spot + time, or decline         |
| Trade / Service exchange | One-line trade offer (screened)    | Accept / decline                              |
| Free                     | Ask for it                         | Choose who gets it (not first-come)           |
| Auction                  | Bid (whole dollars)                | Top bidder gets a meetup request when it ends |

- One open offer per member per listing; sellers can't offer on their own listings.
- Accepting reserves the listing. A spot is required when the campus has spots; the time is
  10 minutes to 14 days ahead. "Mark exchange done" completes it and declines the other offers.
- Cancelling an accepted offer puts the listing back on The Yard (an auction win ends the auction).

### Auctions

- Opening bid ≥ $1, increments $1 / $5 / $10 / $25, 1 hour to 7 days.
- Server-side validation: whole dollars, at least the opening bid or current + increment, no
  seller bids, no outbidding yourself, no bids after the end, 30 bids an hour per member.
- **Anti-sniping:** a bid in the last 2 minutes moves the end to 2 minutes after the bid, up to 60
  minutes past the original end.
- Bidders are anonymous to each other ("Bidder 2"); the seller sees names.
- **pg_cron** job `get-active-yard-auctions` (every minute) closes due auctions: the top bidder
  gets a pending `auction_win` offer and the listing is reserved; no bids → ended. A winner who
  backs out or is declined ends the auction (no second-chance offer).

## Safe meetup spots and geofencing (§21)

- University Admins add spots **where they stand** (GPS ±30 m, no mock locations; no map picker),
  with a 25–200 m check-in radius. Spots must be inside the campus boundary
  (`universities.yard_boundary_m`, default 1.5 km from the campus centre, admin-set 200 m–10 km).
- Meetups: both sides can tap **I'm at the spot** from 30 minutes before to 2 hours after the
  meetup. `yard_arrive` checks the distance, accuracy and mock flag; only the arrival time is
  stored (not the location). The other person is notified. 10 tries per 10 minutes.
- The spots screen also shows how far you are from each spot, computed on the phone only.

## Reports, moderation and enforcement (§40–41)

- Report reasons: prohibited item, drugs, weapons, stolen property, fraud or scam, counterfeit,
  prohibited trade or exchange, misleading, harassment, other (details required). 20 reports a day.
- **3 reports from different members hide the listing** until a University Admin decides.
- **Review queue** (`/yard/review`): held, reported and appealed listings with photos, report
  reasons and details, automated-check labels, the appeal note and the seller's strikes.
  Actions: approve, dismiss reports, remove (note required; photos deleted; strike).
- **Strikes:** auto-rejections and removals. 3 strikes in 30 days → automatic 7-day restriction.
- **Restrictions:** admins pause a member's Yard access for 7 days, 30 days or permanently, and
  can lift it. Restricted members can't list, offer, bid or report, and their listings are hidden.
- University Admins are the top moderators (`yard.moderate` or `moderation.manage`).
- Every decision is written to `audit_log` (`yard.*` actions).

## Rate limits (`yard_limits()`)

10 new listings and 30 submits a day, 30 offers a day, 30 bids an hour, 20 reports a day,
4 photos, $10,000 max price.

## Notifications

Category `yard` (can be turned off in Notification settings): new offers and bids, accepted /
declined, meetup arrivals and cancellations, outbid, auction won / sold / ended, listing live /
held / not published / removed, and "no longer available" when a listing is deleted. Restriction
notices ("Your Yard access is paused / is back") and report thank-yous use the always-on
`account` category.
Notification links are allow-listed: `/yard/<id>`, `/yard/offers/<id>`, `/yard/mine`.

## Search (§33)

`search_campus` includes live Yard listings the member can see ("The Yard · For sale · $25").

## Photos and deletion

- Private bucket `yard-photos` (5 MB, JPEG/PNG/WebP), path `<university>/<listing>/<file>`.
  Sellers manage their own listing's folder; viewers get signed URLs.
- Photos are deleted with the Storage API **before** the row (Storage authorizes through it).
  Moderator removal returns the paths and the moderator's app deletes them.
- Account deletion removes the member's Yard photos first, then the account (listings, offers,
  bids, reports, strikes and restrictions cascade; open buyers are told the listing is gone).

## HYPE MAN

HYPE MAN has no Yard tools: it can't list, promote or rank listings, and nothing in The Yard is
sponsored. Browse ordering is neutral (newest, ending soon, price).

## Files

- Migrations: `20261207003600_yard_notification_category.sql`, `20261207003700_the_yard.sql`,
  `20261207003800_yard_auction_win_withdraw.sql`
- Edge Function: `supabase/functions/yard-submit` (`lib/moderation.ts` is pure and unit-tested)
- App: `src/app/(tabs)/yard.tsx`, `src/app/yard/*`, `src/components/yard/*`, `src/features/yard/*`
- Tests: `supabase/tests/yard_test.sql`, `src/features/yard/__tests__`,
  `src/__tests__/yard-moderation.test.ts`, `scripts/e2e-dev-phase9.mjs` (+ `.sql`)
