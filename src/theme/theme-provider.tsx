import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Appearance, useColorScheme } from 'react-native';

import { logger } from '@/lib/logger';

import { darkColors, lightColors, palette, type ColorScheme, type ThemeColors } from './colors';
import {
  DEFAULT_THEME_PREFERENCE,
  loadThemePreference,
  nativeSchemeFor,
  resolveColorScheme,
  saveThemePreference,
  type ThemePreference,
} from './preference';
import { minTouchTarget, radius, spacing } from './spacing';
import { typography } from './typography';

export interface Theme {
  /** The scheme actually drawn right now. */
  scheme: ColorScheme;
  /** What the person chose in Profile → Appearance. */
  preference: ThemePreference;
  /** Saves the choice on this phone. Rejects if it couldn't be saved (the screen shows why). */
  setPreference: (preference: ThemePreference) => Promise<void>;
  colors: ThemeColors;
  palette: typeof palette;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
  minTouchTarget: number;
}

function buildTheme(
  scheme: ColorScheme,
  preference: ThemePreference,
  setPreference: Theme['setPreference'],
): Theme {
  return {
    scheme,
    preference,
    setPreference,
    colors: scheme === 'dark' ? darkColors : lightColors,
    palette,
    spacing,
    radius,
    typography,
    minTouchTarget,
  };
}

const ThemeContext = createContext<Theme | null>(null);

interface ThemeProviderProps {
  children: ReactNode;
  /**
   * Force a scheme and skip the saved preference (tests, previews). Without it the app
   * follows the saved Appearance choice, which defaults to the phone's setting.
   */
  scheme?: ColorScheme;
}

export function ThemeProvider({ children, scheme }: ThemeProviderProps) {
  const systemScheme = useColorScheme();
  const forced = scheme !== undefined;
  const [preference, setPreferenceState] = useState<ThemePreference>(DEFAULT_THEME_PREFERENCE);
  const [loaded, setLoaded] = useState(forced);

  useEffect(() => {
    if (forced) return;
    let cancelled = false;
    loadThemePreference()
      .then((saved) => {
        if (!cancelled) setPreferenceState(saved);
      })
      .catch((e: unknown) => {
        // Not fatal: the app follows the phone until a choice can be saved again.
        logger.error('Could not read the saved Appearance choice', e);
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [forced]);

  // Native pieces (date pickers, alerts, keyboard) follow the choice too.
  useEffect(() => {
    if (!forced) Appearance.setColorScheme(nativeSchemeFor(preference));
  }, [forced, preference]);

  const setPreference = useCallback(async (next: ThemePreference) => {
    setPreferenceState(next);
    await saveThemePreference(next);
  }, []);

  const resolved: ColorScheme = scheme ?? resolveColorScheme(preference, systemScheme);
  const theme = useMemo(
    () => buildTheme(resolved, preference, setPreference),
    [resolved, preference, setPreference],
  );
  // Keeps the splash screen up (the root layout hides it) until the saved choice is known,
  // so a person who chose Light never sees a dark flash.
  if (!loaded) return null;
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (!theme) {
    throw new Error('useTheme must be used inside <ThemeProvider>.');
  }
  return theme;
}
