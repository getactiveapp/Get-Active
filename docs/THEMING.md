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

The bright Get Active palette is restored (the Dec 28 calmer crimson shades were reverted):

- Light mode: `primary`, `brand`, `danger` and the active tab use `#C81E15` (pressed `#A3170F`).
  Helper/placeholder text and inactive tabs use `#6B6B72`.
- Dark mode: solid red fills with white bold labels (`primary`) and the active tab use the logo red
  `#EC261C` (pressed `#C81E15`). Red text, icons and links (`brand`) use `#F5564C`. Body text and the
  secondary button are pure white `#FFFFFF`.
- Backgrounds stay crisp white `#FFFFFF` in light mode and brand black `#0A0A0A` in dark mode.

## Secondary accent splashes

Red, black and white are the structure (buttons, tab bar, headers, primary actions). The existing
secondary accents are used as splashes on category chips, tags, interest chips, small icons and card
stripes. `accentSplash(name, scheme)` in `src/theme/colors.ts` returns `solid`, `soft` and `onSoft`:

| Accent | Solid (light / dark) | Soft tint (light) | Label on tint (light) | Dark tint / label |
| --- | --- | --- | --- | --- |
| Blue | `#1F7BFF` / `#5C9DFF` | `#DDEBFF` | `#1663D6` | `rgba(31, 123, 255, 0.22)` / `#5C9DFF` |
| Green | `#14C66B` / `#14C66B` | `#D6F7E5` | `#0A7A40` | `rgba(20, 198, 107, 0.20)` / `#14C66B` |
| Yellow | `#FFC814` / `#FFC814` | `#FFF4CC` | `#0A0A0A` | `rgba(255, 200, 20, 0.20)` / `#FFC814` |
| Orange | `#FF7A1A` / `#FF7A1A` | `#FFE7D6` | `#B34700` | `rgba(255, 122, 26, 0.22)` / `#FF7A1A` |

Every label on its tint meets 4.5:1 in both modes (checked in `colors.test.ts`).

`src/theme/__tests__/colors.test.ts` checks WCAG contrast of every text token against every surface
token in both modes (4.5:1), and of button labels and tab icons. One deliberate exception: in dark
mode the brand red button (#EC261C with white bold labels) is 4.3:1, the approved look; the test
holds it to 3:1 (large/bold text).

## Tests

- `src/theme/__tests__/preference.test.ts`: parsing, resolution, native scheme, save/load.
- `src/theme/__tests__/colors.test.ts`: token parity and contrast.
- `src/__tests__/appearance.test.tsx`: the Appearance control end to end (default, switch, saved,
  restored, save failure).
