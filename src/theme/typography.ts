import type { TextStyle } from 'react-native';

/**
 * Type scale. Uses the platform system font (SF Pro on iOS, Roboto on Android) for
 * fast startup and native feel; a custom brand font can be loaded later with expo-font
 * by changing `fontFamily` here only.
 *
 * All sizes respect the user's Dynamic Type / font scale settings (allowFontScaling
 * stays on); `maxFontSizeMultiplier` is applied in the Text component.
 */
export const typography = {
  display: { fontSize: 34, lineHeight: 40, fontWeight: '800', letterSpacing: -0.5 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.3 },
  heading: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  subheading: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 18, fontWeight: '600', letterSpacing: 0.2 },
  overline: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
} as const satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof typography;
