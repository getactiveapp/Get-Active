/** 4pt spacing scale. Use tokens instead of raw numbers so layouts stay consistent. */
export const spacing = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 16,
  xl: 24,
  pill: 999,
} as const;

/** Minimum touch target recommended by Apple HIG (44pt) and Material (48dp). */
export const minTouchTarget = 48;

export type Spacing = keyof typeof spacing;
export type Radius = keyof typeof radius;
