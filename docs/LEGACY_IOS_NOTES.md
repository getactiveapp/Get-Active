# Notes from the original SwiftUI app (`legacy-ios/`)

The Swift app (≈13k lines of SwiftUI views, Firebase backend) was reviewed before the
rebuild. It stays in `legacy-ios/` for reference and isn't part of the Expo build.

## Reused

- **App icon / logo**: the original Swift app icon was used for the first Expo assets.
  Those have been replaced by a cleaner master of the same G+A mark, stored at
  `assets/brand/ga-logo-master.png` and generated into `assets/images/`.
- **Bundle id** `Active.Get.Get-Active` (Apple team `G87DM5F89R`) is reused for the
  production iOS build.
- **Brand colors**: the Swift app used pure `#FF0000` red and `#000000` black. The rebuild
  uses the red sampled from the logo (`#EC261C`) and a near-black, per spec §3.

## Features found (to be rebuilt in their phases)

| Swift screen / manager                                                                                                    | Rebuild phase                  |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| LoginView, TwoFactorAuthView, UndergradAlumniAuthView, ActiveMemberAuthView, ActiveMemberApplicationView                  | 2                              |
| HomeView, MainTabView (Home, Next Door, Friend Finder, Map, Favorites tabs), TutorialView, SplashScreenView               | 3                              |
| EventDetailView, EventPostingView, MyEventsView, AllTodayEventsView, UniversityEventsView, FavoritesView, CalendarManager | 4 / 6                          |
| MapView (campus map)                                                                                                      | 4 / 5                          |
| EventRatingView, AnalyticsView, AnalyticsChartView                                                                        | 6 / 10                         |
| NextDoorView, FriendFinderView, FriendsView, FriendProfileView, UserSearchView                                            | 7                              |
| ChatBotView + AIChatManager (OpenAI)                                                                                      | 8 (HYPE MAN, server-side only) |
| MembershipView, ActiveMemberPaymentView                                                                                   | Stripe phase                   |
| NotificationSettingsView, NotificationManager                                                                             | 12                             |
| PrivacyView, MentalAwarenessRow / MentalHealthResourcesManager, HelpSupportView                                           | 13                             |
| Event categories: Technology, Career, Party, Academic, Vendor, Prayer, Club, Mental Health, Other                         | 4                              |

## Not carried over (and why)

- **MessagesView / ChatView / MessagesManager**: direct messaging is prohibited in this
  version (spec §17).
- **Client-side OpenAI key and email (SMTP) config**: secrets must never ship in the app
  (spec §31, §48). HYPE MAN and email go through Supabase Edge Functions.
- **Client-side password hashing / custom 2FA**: replaced by Supabase Auth.
- **Firebase**: replaced by Supabase per the locked stack.
- **iPad / Mac Catalyst layouts**: phone-first for the first store release.

## Security follow-ups for the legacy code

- `legacy-ios/Get Active/GoogleService-Info.plist` and `legacy-ios/GoogleService-Info-2.plist`
  are committed, and this repo is public. They contain a Firebase API key. Firebase client
  keys aren't secret by themselves, but restrict the key in Google Cloud Console (or delete
  the Firebase project once it's retired), and consider removing the files from history.
