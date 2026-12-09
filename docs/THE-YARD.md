# The Yard (Phase 9)

The Yard is the campus marketplace (spec §34–41). Verified members buy, sell, trade, give away
and auction **items and services** with people at their own university.

**No payments in the app.** Prices are listed prices. Buyers and sellers pay and hand over items
in person, at a meetup place **on campus**. Get Active never takes, holds or processes money,
and the UI says so on The Yard home, the listing form, listings and meetup pages. Yard
monetization (featured listings, fees) is future work only (§54) and nothing for it is built.

**No direct messages (§17).** Buyers send structured offers. Only a trade offer carries text: one
screened line (3–280 characters). Sellers answer by accepting with a meetup pin on campus and a time, or
by declining. Admins are not part of a transaction. No contact details are shared.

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
   least 1), optional suggested meetup spot. Drafts are private.
2. **Submit** (`yard-submit` Edge Function, user JWT):
   - `yard_submit_listing` runs as the seller: permission, restriction, rate limit and the
     **database text screen** (`private.yard_screen`). Normalization defeats spacing, leetspeak,
     repeated letters and emojis (🍃 💊 🔫 …). Allow phrases ("weed eater", "massage gun", "glue
     gun", "wine glass", "bullet journal", "bath bomb", …) avoid false positives. Clearly
     prohibited text is rejected right away. **Nothing illegal may be sold, promoted, advertised
     or traded.** The screen (342 terms, migration 3900 added ~210) covers drugs, paraphernalia
     and slang, alcohol (and alcohol to minors), tobacco/vapes, weapons and ammo, fake IDs and
     forged documents, stolen goods, gambling and betting, sexual services, academic cheating
     services, scams, and coded versions (emojis, leetspeak, spacing, "trade for …").
   - **OpenAI moderation** (`omni-moderation-latest`, free) on the text and every photo.
   - **Meaning classifier** (chat model, the HYPE MAN OpenAI key/model on DEV, or
     `YARD_MODERATION_API_KEY` / `YARD_MODERATION_MODEL`) reads the listing and its first photo
     against The Yard rules. It catches coded wording and goods described without banned words
     (e.g. "my roommate's MacBook, he doesn't know I'm selling it"). Listing text is passed as
     data; instructions inside it are ignored. Its prompt names every banned category above
     (including alcohol to anyone under 21), tells it to treat coded/evasive wording and "trade
     for [coded word]" as prohibited, and keeps auctions allowed (an auction is not gambling).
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
| For sale                 | Request to buy at the listed price | Accept with a pin + time, or decline          |
| Trade / Service exchange | One-line trade offer (screened)    | Accept / decline                              |
| Free                     | Ask for it                         | Choose who gets it (not first-come)           |
| Auction                  | Bid (whole dollars)                | Top bidder gets a meetup request when it ends |

- One open offer per member per listing; sellers can't offer on their own listings.
- Accepting reserves the listing. The seller **drops a pin on the campus map** (or searches an
  address, enters coordinates, or picks one of the campus's suggested spots) and names the place;
  the time is 10 minutes to 14 days ahead. "Mark exchange done" completes it and declines the other offers.
- Cancelling an accepted offer puts the listing back on The Yard. A cancelled auction win by the
  winner puts the **auction back up** (see Auctions).

### Auctions

- Opening bid ≥ $1, increments $1 / $5 / $10 / $25, 1 hour to 7 days.
- Server-side validation: whole dollars, at least the opening bid or current + increment, no
  seller bids, no outbidding yourself, no bids after the end, 30 bids an hour per member.
- **Anti-sniping:** a bid in the last 2 minutes moves the end to 2 minutes after the bid, up to 60
  minutes past the original end.
- Bidders are anonymous to each other ("Bidder 2"); the seller sees names.
- **pg_cron** job `get-active-yard-auctions` (every minute) closes due auctions: the top bidder
  gets a pending `auction_win` offer and the listing is reserved; no bids → ended.
- **Winner backs out → the auction reopens** (migration 3900). If the winner withdraws or cancels
  (pending or accepted), the listing goes back to `active` as a **fresh 24-hour auction**
  (`private.yard_auction_reopen_hours()`, one place to change it) starting again at the opening
  bid. Every earlier bidder gets a "Back on auction" notification (category `yard`, link to the
  listing) so they can bid again; the seller is told too. The old bids are archived
  (`private.yard_past_bids`) and cleared, so a stale second-highest bid can't auto-win. The member
  who backed out is **barred from bidding on that auction again** (`private.yard_auction_barred`,
  the listing shows them a message) and isn't invited back. There is no strike: the existing
  strike kinds are for rejected/removed listings only, so the penalty is the bar. If the
  **seller** declines the winner, or the winner's account is deleted, the auction still ends
  (the seller's choice / nobody left to ask). The reopening is audited (`yard.auction_reopened`).

## Campus meetups and geofencing (§21)

**Every transaction happens on campus.** Admins are not part of a transaction and don't have to
be anywhere.

- **The seller sets the meetup place.** When accepting, the seller drops a pin on the campus map
  (tap/drag the map, search an address or building, enter coordinates, or optionally use their
  location), names the place (3–80 characters, screened) and picks a 25–200 m check-in radius
  (default 75 m). The pin is stored on the offer (`meetup_place`, `meetup_latitude`,
  `meetup_longitude`, `meetup_radius_m`).
- **The backend rejects any pin outside the campus boundary** (`yard_respond_offer`): the
  boundary is `universities.yard_boundary_m` around the campus centre (default 1.5 km, admin-set
  200 m–10 km), not a fixed number. Error: "Meetups must be on campus. That pin is X m from the
  campus centre and the campus boundary is Y m." The app shows the same check as you place the
  pin.
- **Suggested spots are optional quick picks.** University Admins can add suggested spots by
  pin, coordinates or address (no need to be there, GPS is just an optional convenience); they
  must also be inside the campus boundary (database guard). A meetup no longer needs one.
- **Check-ins are verified on campus, in the backend.** Both people can tap **I'm at the meetup
  spot** from 30 minutes before to 2 hours after the meetup. `yard_arrive` checks, in order:
  accuracy (±30 m), mock location, **inside the campus boundary** (`off_campus` otherwise, with
  the distance and the boundary), then the distance to the pin (`outside`) and records only the
  arrival time (not the location). Off-campus message: "You're off campus … Meetups and check-ins
  only happen on campus." 10 tries per 10 minutes.
- Old meetups made before 3900 keep their spot (copied onto the offer).
- The spots screen shows how far you are from each suggested spot, computed on the phone only.
- **Map:** a small built-in slippy map (no map SDK) on OpenStreetMap tiles with "© OpenStreetMap
  contributors". Public OSM tiles and the Nominatim address search are for development and light
  use; **set `EXPO_PUBLIC_YARD_TILE_URL` to a keyed tile provider before a production launch**
  (and swap the geocoder if volume grows).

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
declined, meetup arrivals and cancellations, outbid, "Back on auction", auction won / sold / ended, listing live /
held / not published / removed, and "no longer available" when a listing is deleted. Restriction
notices ("Your Yard access is paused / is back") and report thank-yous use the always-on
`account` category.
Notification links are allow-listed: `/yard/<id>`, `/yard/offers/<id>`, `/yard/mine`.

## Search (§33)

`search_campus` includes live Yard listings the member can see ("The Yard · For sale · $25").

## Photos and deletion

- Sellers add photos on the listing form with **Take photo** (camera) or **Choose from library**
  (Jalen, 2026-12-09: sellers should be able to add their own pictures so the listing is credible
  to the buyer). Both use `pickPhoto()` from `src/features/profile/photo.ts`, which asks for camera
  permission and throws a clear `PhotoPermissionError` ("Camera access is off for Get Active. Turn
  it on in Settings, or choose a photo from your library.") when it's denied. The
  `expo-image-picker` plugin in `app.config.ts` sets the iOS camera/photo-library usage strings
  (now mentioning Yard listings as well as the profile picture); Android `CAMERA` comes from the
  expo-image-picker library manifest. Camera photos are cropped 4:3 like library photos, uploaded
  to the same bucket on save, and go through the same AI photo check in `yard-submit`.
- Hint under the Photos label: items "Use your own photos of the actual item."; services
  "Optional. Add your own real photos of your work. Buyers trust real photos." (services stay
  optional). No "verified photo" claim. Up to 4 photos, unchanged (`YARD.maxPhotos`).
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
  `20261207003800_yard_auction_win_withdraw.sql`,
  `20261207003900_yard_pins_reopen_screening.sql` (seller pins, campus-only check-ins, auction
  reopen, wider screening),
  `20261207004000_yard_offer_notification_copy.sql` (the seller's "new offer" notification says
  "Accept it and drop a meetup pin on campus with a time." instead of "…pick a safe meetup spot…")
- Edge Function: `supabase/functions/yard-submit` (`lib/moderation.ts` is pure and unit-tested)
- App: `src/app/(tabs)/yard.tsx`, `src/app/yard/*`, `src/components/yard/*`, `src/features/yard/*`
- Tests: `supabase/tests/yard_test.sql`, `src/features/yard/__tests__`,
  `src/__tests__/yard-moderation.test.ts`, `scripts/e2e-dev-phase9.mjs` (+ `.sql`)
