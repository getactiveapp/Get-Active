import { describe, expect, it } from '@jest/globals';

import { accentSplash, darkColors, lightColors, type ThemeColors } from '../colors';

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function blend(rgba: string, bg: string): string {
  const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(rgba);
  if (!m) return rgba;
  const a = Number(m[4]);
  const base = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  const top = [Number(m[1]), Number(m[2]), Number(m[3])];
  return (
    '#' +
    top
      .map((c, i) =>
        Math.round(c * a + (base[i] ?? 0) * (1 - a))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

type Key = Exclude<keyof ThemeColors, 'accent'>;
const backgrounds: Key[] = ['background', 'surface', 'surfaceAlt', 'card'];
const texts: Key[] = [
  'text',
  'textMuted',
  'textSecondary',
  'brand',
  'danger',
  'success',
  'warning',
  'info',
];

describe('theme tokens', () => {
  it('light and dark define exactly the same tokens', () => {
    expect(Object.keys(lightColors).sort()).toEqual(Object.keys(darkColors).sort());
  });

  it('light mode is white/very light gray with black text', () => {
    expect(lightColors.background).toBe('#FFFFFF');
    expect(luminance(lightColors.surface)).toBeGreaterThan(0.9);
    expect(luminance(lightColors.text)).toBeLessThan(0.01);
    expect(darkColors.background).toBe('#0A0A0A');
  });

  it.each([
    ['light', lightColors],
    ['dark', darkColors],
  ] as const)('%s: text tokens meet WCAG AA (4.5:1) on every surface', (_name, c) => {
    for (const bg of backgrounds) {
      for (const fg of texts) {
        expect({ bg, fg, ratio: contrast(c[fg], c[bg]) >= 4.5 }).toEqual({ bg, fg, ratio: true });
      }
    }
  });

  it('light: button and tab bar text meet AA', () => {
    expect(contrast(lightColors.onPrimary, lightColors.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lightColors.onPrimary, lightColors.primaryPressed)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lightColors.onSecondary, lightColors.secondary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lightColors.onDanger, lightColors.danger)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lightColors.tabIconInactive, lightColors.tabBar)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lightColors.tabIconActive, lightColors.tabBar)).toBeGreaterThanOrEqual(4.5);
  });

  it('dark: the brand red button keeps the original look and clears the 3:1 large-text bar', () => {
    // Brand red #EC261C with white bold labels is 4.3:1, the approved dark look.
    expect(contrast(darkColors.onPrimary, darkColors.primary)).toBeGreaterThanOrEqual(3);
    expect(contrast(darkColors.onSecondary, darkColors.secondary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(darkColors.onDanger, darkColors.danger)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(darkColors.tabIconInactive, darkColors.tabBar)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('bright palette and secondary accents', () => {
  it('restores the original bright reds and crisp text', () => {
    expect(lightColors.primary).toBe('#C81E15');
    expect(lightColors.brand).toBe('#C81E15');
    expect(lightColors.tabIconActive).toBe('#C81E15');
    expect(lightColors.textMuted).toBe('#6B6B72');
    expect(darkColors.primary).toBe('#EC261C');
    expect(darkColors.tabIconActive).toBe('#EC261C');
    expect(darkColors.brand).toBe('#F5564C');
    expect(darkColors.text).toBe('#FFFFFF');
    expect(darkColors.secondary).toBe('#FFFFFF');
  });

  it.each(['light', 'dark'] as const)(
    '%s: accent splash labels meet AA on their tint',
    (scheme) => {
      for (const name of ['blue', 'green', 'yellow', 'orange'] as const) {
        const s = accentSplash(name, scheme);
        // Dark tints are translucent, so blend them over the dark background and card first.
        const bgs =
          scheme === 'light'
            ? [s.soft]
            : [darkColors.background, darkColors.card].map((bg) => blend(s.soft, bg));
        for (const bg of bgs) {
          expect({ name, bg, ok: contrast(s.onSoft, bg) >= 4.5 }).toEqual({ name, bg, ok: true });
        }
      }
    },
  );
});
