import { describe, expect, it } from '@jest/globals';

import { darkColors, lightColors, type ThemeColors } from '../colors';

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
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

  it('light: the calm crimson keeps white labels and red text well above AA', () => {
    expect(contrast(lightColors.onPrimary, lightColors.primary)).toBeGreaterThanOrEqual(6);
    expect(contrast(lightColors.brand, lightColors.background)).toBeGreaterThanOrEqual(5.5);
    expect(contrast(lightColors.brand, lightColors.surface)).toBeGreaterThanOrEqual(5.5);
    expect(contrast(lightColors.brand, lightColors.brandSoft)).toBeGreaterThanOrEqual(4.5);
  });

  it('dark: the calm crimson button meets AA for white labels, and red text meets AA on dark surfaces', () => {
    expect(contrast(darkColors.onPrimary, darkColors.primary)).toBeGreaterThanOrEqual(4.7);
    expect(contrast(darkColors.onPrimary, darkColors.primaryPressed)).toBeGreaterThanOrEqual(4.7);
    for (const bg of backgrounds) {
      expect({ bg, ratio: contrast(darkColors.primary, darkColors[bg]) >= 3 }).toEqual({
        bg,
        ratio: true,
      });
    }
    expect(contrast(darkColors.tabIconActive, darkColors.tabBar)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(darkColors.onSecondary, darkColors.secondary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(darkColors.onDanger, darkColors.danger)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(darkColors.tabIconInactive, darkColors.tabBar)).toBeGreaterThanOrEqual(4.5);
  });
});
