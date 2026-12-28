/**
 * Get Active color system (spec §3).
 *
 * Primary identity: red, black, white. Accents (blue, green, yellow, orange) are used
 * strategically for categories, status, badges, charts and highlights. They support,
 * never replace, the red/black/white identity.
 *
 * `palette.red[500]` is sampled from the official G + A logo mark. The UI reds are calmer
 * crimson shades of that same red, tuned so buttons, links and helper text stay easy on the
 * eye for every age while the red, black and white identity stays unmistakable.
 */
export const palette = {
  red: {
    50: '#FFF1F0',
    100: '#FFDCD9',
    300: '#FF8A80',
    400: '#F0726B', // calm red for text and icons on dark surfaces (AA)
    500: '#EC261C', // brand red sampled from the G + A logo (kept for the logo artwork only)
    550: '#C93630', // calm crimson for solid red fills with white labels in dark mode (AA)
    600: '#B91C1C', // calm crimson for fills, text and icons in light mode (AA)
    700: '#991B1B', // pressed state in light mode
    800: '#A82824', // pressed state in dark mode
    900: '#5C0A05',
  },
  neutral: {
    0: '#FFFFFF',
    50: '#F7F7F8',
    100: '#EDEDEF',
    200: '#DADADD',
    300: '#BDBDC2',
    400: '#8E8E95',
    500: '#6B6B72',
    600: '#4A4A50',
    700: '#2E2E33',
    800: '#1C1C20',
    900: '#121214',
    950: '#0A0A0A', // brand black
  },
  blue: { 400: '#5C9DFF', 500: '#1F7BFF', 600: '#1663D6', 100: '#DDEBFF' },
  green: { 500: '#14C66B', 600: '#0E9F55', 700: '#0A7A40', 100: '#D6F7E5' },
  yellow: { 500: '#FFC814', 600: '#D9A600', 100: '#FFF4CC' },
  orange: { 500: '#FF7A1A', 600: '#E0600A', 700: '#B34700', 100: '#FFE7D6' },
} as const;

export type ColorScheme = 'light' | 'dark';

export interface ThemeColors {
  /** Screen background */
  background: string;
  /** Raised surfaces: cards, sheets, inputs */
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  /** Between `text` and `textMuted`: descriptions, secondary lines. */
  textSecondary: string;
  textInverse: string;
  /**
   * Brand red for text, icons, links and outlines on `background`/`surface` (deeper in light
   * mode, lighter in dark mode, so it always meets AA contrast).
   */
  brand: string;
  /** Tinted brand background (selected rows, highlights). */
  brandSoft: string;
  /** List-row / tile surface (Next Door schools and events, Friend Finder panels). */
  card: string;
  cardPressed: string;
  /** Small drag handle on bottom sheets. */
  handle: string;
  /**
   * Solid brand red fill for primary actions, always paired with `onPrimary` labels. In dark
   * mode this is deeper than `brand`, because a fill that carries white text and a red drawn
   * on a dark surface need opposite brightness to stay readable.
   */
  primary: string;
  primaryPressed: string;
  onPrimary: string;
  /** Secondary (black/white inverted) action */
  secondary: string;
  secondaryPressed: string;
  onSecondary: string;
  danger: string;
  /** Text/icon color on a solid `danger` background. */
  onDanger: string;
  success: string;
  warning: string;
  info: string;
  accent: {
    blue: string;
    green: string;
    yellow: string;
    orange: string;
  };
  tabBar: string;
  tabIconActive: string;
  tabIconInactive: string;
  overlay: string;
}

export const lightColors: ThemeColors = {
  background: palette.neutral[0],
  surface: palette.neutral[50],
  surfaceAlt: palette.neutral[100],
  border: palette.neutral[200],
  text: palette.neutral[950],
  textMuted: '#5F5F66',
  textSecondary: palette.neutral[600],
  textInverse: palette.neutral[0],
  brand: palette.red[600],
  brandSoft: palette.red[50],
  card: palette.neutral[50],
  cardPressed: palette.neutral[100],
  handle: palette.neutral[300],
  primary: palette.red[600],
  primaryPressed: palette.red[700],
  onPrimary: palette.neutral[0],
  secondary: palette.neutral[950],
  secondaryPressed: palette.neutral[700],
  onSecondary: palette.neutral[0],
  danger: palette.red[600],
  onDanger: palette.neutral[0],
  success: palette.green[700],
  warning: palette.orange[700],
  info: palette.blue[600],
  accent: {
    blue: palette.blue[500],
    green: palette.green[500],
    yellow: palette.yellow[500],
    orange: palette.orange[500],
  },
  tabBar: palette.neutral[0],
  tabIconActive: palette.red[600],
  tabIconInactive: '#5F5F66',
  overlay: 'rgba(10, 10, 10, 0.5)',
};

export const darkColors: ThemeColors = {
  background: palette.neutral[950],
  surface: palette.neutral[900],
  surfaceAlt: palette.neutral[800],
  border: palette.neutral[700],
  text: '#F3F4F6',
  textMuted: palette.neutral[400],
  textSecondary: palette.neutral[300],
  textInverse: palette.neutral[950],
  brand: palette.red[400],
  brandSoft: 'rgba(201, 54, 48, 0.25)',
  card: palette.neutral[800],
  cardPressed: palette.neutral[700],
  handle: palette.neutral[600],
  primary: palette.red[550],
  primaryPressed: palette.red[800],
  onPrimary: palette.neutral[0],
  secondary: '#F3F4F6',
  secondaryPressed: palette.neutral[200],
  onSecondary: palette.neutral[950],
  danger: palette.red[300],
  onDanger: palette.neutral[950],
  success: palette.green[500],
  warning: palette.orange[500],
  info: palette.blue[400],
  accent: {
    blue: palette.blue[500],
    green: palette.green[500],
    yellow: palette.yellow[500],
    orange: palette.orange[500],
  },
  tabBar: palette.neutral[950],
  tabIconActive: palette.red[400],
  tabIconInactive: palette.neutral[400],
  overlay: 'rgba(0, 0, 0, 0.6)',
};
