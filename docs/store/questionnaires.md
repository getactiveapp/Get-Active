# Questionnaire draft answers (DRAFT — based on the code as of Phase 15)

## Age rating (Apple's age-rating questions; Google IARC)

- Violence, sexual content, profanity, horror, gambling, drugs/alcohol depicted in the app's own content: **None**.
- User-generated content: **Yes** (posts, photos, events, Yard listings, comments). Moderation: report, block,
  automated text moderation (OpenAI moderation on HYPE MAN and Yard), University Admin review.
- Users can communicate/interact: **Yes** (posts, comments, Yard offers). No private 1:1 chat between members.
- Shares location with other users: **No** (location is used only for the user's own check-in; Friend Finder is an opt-in classmate match feature with no location).
- AI chatbot / generative AI: **Yes** (HYPE MAN) — Apple's 2025 questionnaire asks about this explicitly.
- Unrestricted web access: **No**. Gambling/contests: **No**. Medical: **No**.
- Purchases: **Yes** (Active Alum / Active Member subscriptions via Stripe on the web).
- Expected result: likely **13+ (Apple) / Teen (IARC)**; final rating is computed by the stores. Minimum age to use Get Active: **17+** (Jalen, t89u). The store-computed rating may differ from the minimum age in the Terms.

## Apple App Privacy ("nutrition label")

Tracking: **No** (no third-party ads, no data broker sharing, no IDFA). All items below are **linked to the user**, used for **App Functionality** unless noted.

| Apple data type                                                        | Collected?                 | Notes                                                                                                        |
| ---------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Contact info: Name                                                     | Yes                        | profile                                                                                                      |
| Contact info: Email address                                            | Yes                        | university email, account                                                                                    |
| Location: Precise location                                             | Yes                        | sent at check-in to compute distance; coordinates not stored (Apple still counts transmission as collection) |
| User content: Photos or videos                                         | Yes                        | profile photo, posts, Yard                                                                                   |
| User content: Other user content                                       | Yes                        | posts, comments, events, Yard listings, HYPE MAN messages, reports                                           |
| User content: Customer support                                         | [if support email is used] |                                                                                                              |
| Identifiers: User ID                                                   | Yes                        | account id                                                                                                   |
| Identifiers: Device ID                                                 | Yes                        | Expo push token (App Functionality)                                                                          |
| Purchases: Purchase history                                            | Yes                        | subscription status from Stripe                                                                              |
| Financial info: Payment info                                           | No                         | Stripe hosts the card form; app never receives card data                                                     |
| Usage data: Product interaction                                        | Yes                        | active-day dates for aggregate analytics (Analytics + App Functionality)                                     |
| Other data: education (university, grad year, major, account type)     | Yes                        | Other Data Types                                                                                             |
| Sensitive info, health, contacts, browsing/search history, diagnostics | No                         | (confirm no crash-reporting SDK is added before submission)                                                  |

## Google Play Data safety

- Data encrypted in transit: **Yes**. Users can request deletion: **Yes** (in-app + https://getactive-app.merlin.site/delete-account).
- Data shared with third parties: providers acting on our behalf (Supabase, OpenAI, Stripe, Expo/FCM) count as
  **service providers, not "sharing"** under Google's definitions.

| Google category / type                                                                  | Collected | Purpose                               | Optional?                         |
| --------------------------------------------------------------------------------------- | --------- | ------------------------------------- | --------------------------------- |
| Location: Precise location                                                              | Yes       | App functionality (check-in)          | Optional (manual check-in exists) |
| Location: Approximate                                                                   | No        |                                       |                                   |
| Personal info: Name, Email, User IDs                                                    | Yes       | Account management, App functionality | Required                          |
| Personal info: Other (university, grad year, major)                                     | Yes       | App functionality                     | Partly optional                   |
| Photos and videos: Photos                                                               | Yes       | App functionality                     | Optional                          |
| Messages: Other in-app messages (HYPE MAN, comments)                                    | Yes       | App functionality                     | Optional                          |
| App activity: Other user-generated content                                              | Yes       | App functionality                     | Optional                          |
| App activity: App interactions (active days)                                            | Yes       | Analytics                             | Required                          |
| Financial info: Purchase history                                                        | Yes       | App functionality                     | Optional                          |
| Device or other IDs (push token)                                                        | Yes       | App functionality                     | Optional                          |
| Ephemeral processing: location fix is processed and discarded (coordinates not stored). |
