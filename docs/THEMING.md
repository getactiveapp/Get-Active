# Theming: light and dark mode

The whole app follows one theme. Dark is the original Get Active look (brand black, red accents).
Light uses white and very light gray surfaces, black text and red accents.

## How it works

- `src/theme/colors.ts` holds the color tokens for both modes (`lightColors`, `darkColors`). Both
  have exactly the same keys; a unit test checks that.
- `src/theme/theme-provider.tsx`: `ThemeProvider` (mounted once in `src/app/_layout.tsx`) and the
  `useTheme()` hook, which returns `{ scheme, preference, setPreference, colors, spacing, radius,
typography, palette }`.
- `src/theme/preference.ts`: the System / Light / Dark choice. Pure helpers
  (`parseThemePreference`, `resolveColorScheme`, `nativeSchemeFor`) plus load/save.
- `src/components/appearance-setting.tsx`: the control shown in **Profile → Settings →
  Appearance**.

### Default and storage

- The default is **System**: the app follows the phone's light/dark setting (`app.config.ts` has
  `userInterfaceStyle: 'automatic'`). If the phone reports nothing, the app uses dark.
- The choice is saved **on the phone only**, in `expo-secure-store` (key
  `getactive.theme.preference`), the same storage the app already uses for device settings. There is
  no database column and no migration. Choosing System removes the saved value.
- The provider keeps the splash screen up until the saved choice is read, so someone who chose
  Light never sees a dark flash. If reading fails the error is logged and the app follows the phone.
  If saving fails the choice still applies for the session and the Appearance control says it
  couldn't be saved.
- The provider also calls `Appearance.setColorScheme`, so native pieces (date pickers, alerts,
  keyboard) follow the choice.

## Writing screens

- Use `useTheme().colors`, never a hex value or `palette.*` for something that sits on the screen
  background. `Text` takes a `color` prop that names a token (`textMuted`, `textSecondary`, `brand`…).
- Tokens beyond the basics: `card` / `cardPressed` (list rows and tiles), `brand` (red text and icons;
  deeper in light mode for contrast), `brandSoft` (tinted highlight), `handle` (sheet grabber),
  `onDanger`.
- White on a red fill is `colors.onPrimary`; the fill is `colors.primary`.
- `palette.*` is only for things that are the same in both modes: the brand gradient, text drawn over
  a photo, and scrims.
- Do not wrap a screen in `<ThemeProvider scheme="dark">` to force a look. (The `scheme` prop exists
  for tests.)

## What stays dark in both modes (on purpose)

- Text over photos: the Friend Finder swipe card (dark gradient overlay), event cards in the Home
  carousel, the heart/back/"more" buttons on event images, and the brand gradient used when an event
  has no photo.
- The G + A logo is not changed. The existing artwork has a white outline and a transparent
  background, so it reads on white and on black.
- Organization logo placeholders keep their black tile with the red initials (they stand in for a
  logo).
- The native splash screen follows the **phone's** setting, not the in-app choice, because the app
  hasn't started yet: white in light mode, brand black in dark mode (`app.config.ts`, expo-splash-screen
  `dark`). The Android adaptive icon background is unchanged.

## Contrast

The UI reds are calmer crimson shades of the logo red, chosen to be easy on the eye for every age
while staying unmistakably Get Active red:

- Light mode: `primary`, `brand`, `danger` and the active tab use `#B91C1C` (pressed `#991B1B`).
- Dark mode: solid red fills with white labels (`primary`) use `#C93630` (pressed `#A82824`).
  Red text, icons, links, outlines and the active tab (`brand`, `tabIconActive`) use the lighter
  `#F0726B`, because a red drawn on a dark surface has to be lighter to stay readable. Use
  `colors.brand`, not `colors.primary`, for red text and icons.
- Dark mode body text is soft white `#F3F4F6` instead of pure white, which reduces glare on the
  near-black background. Light mode helper/placeholder text (`textMuted`) is `#5F5F66`.
- `palette.red[500]` (`#EC261C`) stays the logo red and is only kept for the logo artwork and the
  splash pulse ring.

`src/theme/__tests__/colors.test.ts` checks WCAG contrast of every text token against every surface
token in both modes (4.5:1), and of button labels and tab icons. White labels on the red button
must reach 6:1 in light mode and 4.7:1 in dark mode.

## Tests

- `src/theme/__tests__/preference.test.ts`: parsing, resolution, native scheme, save/load.
- `src/theme/__tests__/colors.test.ts`: token parity and contrast.
- `src/__tests__/appearance.test.tsx`: the Appearance control end to end (default, switch, saved,
  restored, save failure).
