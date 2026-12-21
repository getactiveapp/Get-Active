# Store listing metadata (DRAFT)

| Field                         | Draft                                                                                                                                               | Limit                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| App name (Apple App Store)    | Get Active - Campus (the plain name was taken on the App Store; Jalen created the app with this name, t98u). The home-screen name stays Get Active. | 30 (Apple) / 30 (Google) |
| App name (Google Play)        | Get Active                                                                                                                                          | 30 (Apple) / 30 (Google) |
| Apple subtitle                | Campus events, check-in & more                                                                                                                      | 30                       |
| Google short description      | Your campus: events, check-ins, orgs, The Yard and HYPE MAN.                                                                                        | 80                       |
| Apple promotional text        | Find what's happening on campus tonight, check in with one tap, and see what your organizations are up to.                                          | 170                      |
| Primary category              | Social Networking (alt: Lifestyle / Education — decision)                                                                                           |                          |
| Secondary category (Apple)    | Lifestyle                                                                                                                                           |                          |
| Keywords (Apple, 100 chars)   | campus,college,university,events,student,check in,organizations,alumni,marketplace,greek                                                            | 100                      |
| Support URL                   | https://www.getactiveapp.net/support (must be a live page with contact info — required by Apple 1.2/Google)                                         |                          |
| Marketing URL                 | https://www.getactiveapp.net (optional)                                                                                                             |                          |
| Privacy Policy URL            | https://www.getactiveapp.net/privacy — host docs/legal/privacy-policy.md publicly; required by both stores                                          |                          |
| Account deletion URL (Google) | https://www.getactiveapp.net/delete-account — see review-notes.md                                                                                   |                          |
| Copyright                     | [YEAR] Get Active                                                                                                                                   |                          |
| Support email                 | Getactive.engage@gmail.com (confirmed by Jalen, t102u)                                                                                              |                          |
| Terms of Use URL              | https://www.getactiveapp.net/terms — host docs/legal/terms-of-use.md                                                                                |                          |
| Refund Policy URL             | https://www.getactiveapp.net/refund-policy — host docs/legal/refund-policy.md                                                                       |                          |

## Description (draft, ≤4000 chars)

Get Active is the campus-life app for your university.

• Events — see what's happening on campus, RSVP, and check in with one tap when you arrive (I'm Here).
• Organizations — follow clubs and organizations, see their posts and events.
• The Yard — buy, sell and swap with verified members of your university, with safety tips built in.
• HYPE MAN — ask what's going on tonight, what to wear for the weather, or what's coming up this week.
• Alumni — stay connected with your school as an Active Alum.
• Safety first — report and block, university moderation, and clear control over location and notifications.

Get Active uses your location only to confirm event check-ins, and never saves your exact location.
Automatic check-in is optional and off unless you turn it on.

Membership requires a university email address. Active Alum and Active Member are optional paid memberships.

Only list features that work in the submitted build. Remove any bullet that isn't live at a participating university.

## App Store Connect / store identifiers

| Item                       | Value                                                               |
| -------------------------- | ------------------------------------------------------------------- |
| Apple Team ID              | 37N9BQ48VB (set as `appleTeamId` in eas.json submit.production.ios) |
| App Store Connect Apple ID | 6849899840 (set as `ascAppId` in eas.json submit.production.ios)    |
| iOS bundle ID              | Active.Get.Get-Active                                               |
| Android package            | com.getactive.app                                                   |
| SKU (Apple, internal)      | get-active-ios                                                      |
| App Store listing name     | Get Active - Campus                                                 |
| Home-screen name           | Get Active                                                          |
| Launch version             | 1.0.0                                                               |
| Availability               | US-only App Store, Stripe web checkout (confirmed t82s670)          |
