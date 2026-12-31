/**
 * Get Active color system (spec §3).
 *
 * Primary identity: red, black, white. Accents (blue, green, yellow, orange) are used
 * strategically for categories, status, badges, charts and highlights. They support,
 * never replace, the red/black/white identity.
 *
 * `brand.red` is sampled from the official G + A logo mark.
 */
export const palette = {
  red: {
    50: '#FFF1F0',
    100: '#FFDCD9',
    300: '#FF8A80',
    400: '#F5564C', // brand red for text and icons on dark surfaces (AA)
    500: '#EC261C', // brand red (logo)
    600: '#C81E15', // pressed / text-on-white (AA contrast)
    700: '#A3170F',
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

/**
 * Secondary accent splashes (spec §3): green, yellow, orange and blue, used for category
 * chips, tags, small icons and card stripes. Red, black and white stay the structure.
 */
export type AccentName = 'blue' | 'green' | 'yellow' | 'orange';

export interface AccentSplash {
  /** Vivid accent, for stripes, dots and icons. */
  solid: string;
  /** Tinted pill background. */
  soft: string;
  /** Label / icon color on `soft`. */
  onSoft: string;
}

const lightSplashes: Record<AccentName, AccentSplash> = {
  blue: { solid: palette.blue[500], soft: palette.blue[100], onSoft: palette.blue[600] },
  green: { solid: palette.green[500], soft: palette.green[100], onSoft: palette.green[700] },
  yellow: { solid: palette.yellow[500], soft: palette.yellow[100], onSoft: palette.neutral[950] },
  orange: { solid: palette.orange[500], soft: palette.orange[100], onSoft: palette.orange[700] },
};

const darkSplashes: Record<AccentName, AccentSplash> = {
  blue: { solid: palette.blue[400], soft: 'rgba(31, 123, 255, 0.22)', onSoft: palette.blue[400] },
  green: {
    solid: palette.green[500],
    soft: 'rgba(20, 198, 107, 0.20)',
    onSoft: palette.green[500],
  },
  yellow: {
    solid: palette.yellow[500],
    soft: 'rgba(255, 200, 20, 0.20)',
    onSoft: palette.yellow[500],
  },
  orange: {
    solid: palette.orange[500],
    soft: 'rgba(255, 122, 26, 0.22)',
    onSoft: palette.orange[500],
  },
};

export function accentSplash(name: AccentName, scheme: ColorScheme): AccentSplash {
  return (scheme === 'light' ? lightSplashes : darkSplashes)[name];
}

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
  /** Brand red for text and icons on `background`/`surface` (darker in light mode for AA contrast). */
  brand: string;
  /** Tinted brand background (selected rows, highlights). */
  brandSoft: string;
  /** List-row / tile surface (Next Door schools and events, Friend Finder panels). */
  card: string;
  cardPressed: string;
  /** Small drag handle on bottom sheets. */
  handle: string;
  /** Brand primary action color */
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
  textMuted: palette.neutral[500],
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
  tabIconInactive: palette.neutral[500],
  overlay: 'rgba(10, 10, 10, 0.5)',
};

export const darkColors: ThemeColors = {
  background: palette.neutral[950],
  surface: palette.neutral[900],
  surfaceAlt: palette.neutral[800],
  border: palette.neutral[700],
  text: palette.neutral[0],
  textMuted: palette.neutral[400],
  textSecondary: palette.neutral[300],
  textInverse: palette.neutral[950],
  brand: palette.red[400],
  brandSoft: 'rgba(236, 38, 28, 0.25)',
  card: palette.neutral[800],
  cardPressed: palette.neutral[700],
  handle: palette.neutral[600],
  primary: palette.red[500],
  primaryPressed: palette.red[600],
  onPrimary: palette.neutral[0],
  secondary: palette.neutral[0],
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
  tabIconActive: palette.red[500],
  tabIconInactive: palette.neutral[400],
  overlay: 'rgba(0, 0, 0, 0.6)',
};
