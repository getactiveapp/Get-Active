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
  blue: { 500: '#1F7BFF', 600: '#1663D6', 100: '#DDEBFF' },
  green: { 500: '#14C66B', 600: '#0E9F55', 100: '#D6F7E5' },
  yellow: { 500: '#FFC814', 600: '#D9A600', 100: '#FFF4CC' },
  orange: { 500: '#FF7A1A', 600: '#E0600A', 100: '#FFE7D6' },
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
  textInverse: string;
  /** Brand primary action color */
  primary: string;
  primaryPressed: string;
  onPrimary: string;
  /** Secondary (black/white inverted) action */
  secondary: string;
  secondaryPressed: string;
  onSecondary: string;
  danger: string;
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
  textInverse: palette.neutral[0],
  primary: palette.red[600],
  primaryPressed: palette.red[700],
  onPrimary: palette.neutral[0],
  secondary: palette.neutral[950],
  secondaryPressed: palette.neutral[700],
  onSecondary: palette.neutral[0],
  danger: palette.red[600],
  success: palette.green[600],
  warning: palette.orange[600],
  info: palette.blue[600],
  accent: {
    blue: palette.blue[500],
    green: palette.green[500],
    yellow: palette.yellow[500],
    orange: palette.orange[500],
  },
  tabBar: palette.neutral[950],
  tabIconActive: palette.red[500],
  tabIconInactive: palette.neutral[300],
  overlay: 'rgba(10, 10, 10, 0.5)',
};

export const darkColors: ThemeColors = {
  background: palette.neutral[950],
  surface: palette.neutral[900],
  surfaceAlt: palette.neutral[800],
  border: palette.neutral[700],
  text: palette.neutral[0],
  textMuted: palette.neutral[400],
  textInverse: palette.neutral[950],
  primary: palette.red[500],
  primaryPressed: palette.red[600],
  onPrimary: palette.neutral[0],
  secondary: palette.neutral[0],
  secondaryPressed: palette.neutral[200],
  onSecondary: palette.neutral[950],
  danger: palette.red[300],
  success: palette.green[500],
  warning: palette.orange[500],
  info: palette.blue[500],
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
