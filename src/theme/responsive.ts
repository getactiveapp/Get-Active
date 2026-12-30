import { useWindowDimensions } from 'react-native';

import { spacing } from './spacing';

/**
 * Responsive breakpoints for Get Active across every screen size:
 * - compact: < 360pt (iPhone SE 1st gen, narrow Android phones, narrow iPad Slide Over)
 * - phone:   360–767pt (standard and large phones)
 * - tablet:  768–1199pt (iPads portrait/landscape, Android tablets, narrow laptop windows)
 * - desktop: >= 1200pt (laptop/desktop browsers, Apple Silicon Mac windows, large iPad Pro landscape)
 */
export const BREAKPOINTS = {
  compactMax: 359,
  tablet: 768,
  desktop: 1200,
} as const;

export type ScreenSize = 'compact' | 'phone' | 'tablet' | 'desktop';

/**
 * Content width presets for Screen and top-level containers:
 * - narrow:  auth screens, forms, and long-form reading (max 600pt)
 * - default: detail screens, social feeds, profile, settings, chat (max 760pt)
 * - wide:    discovery grids like Home, The Yard, Events, Dashboard (max 1120pt)
 * - full:    unconstrained (edge-to-edge)
 */
export type ContentWidth = 'narrow' | 'default' | 'wide' | 'full' | number;

export type GridPreset = 'cards' | 'posts';

export const CONTENT_MAX_WIDTH: Record<Exclude<ContentWidth, 'full' | number>, number> = {
  narrow: 600,
  default: 760,
  wide: 1120,
};

export interface ResponsiveLayout {
  width: number;
  height: number;
  size: ScreenSize;
  /** True on narrow phones (< 360pt), e.g. 320pt iPhone SE or iPad Slide Over. */
  isCompact: boolean;
  /** True on any phone-width viewport (< 768pt), including compact phones. */
  isPhone: boolean;
  /** True on tablet-width viewports (768–1199pt). */
  isTablet: boolean;
  /** True on laptop/desktop viewports (>= 1200pt). */
  isDesktop: boolean;
  /** True on tablet or desktop viewports (>= 768pt). */
  isWide: boolean;
  /** True when viewport width exceeds height. */
  isLandscape: boolean;
  /** Recommended horizontal page padding for the current viewport width. */
  horizontalPadding: number;
  /** Maximum width for modal bottom sheets and dialogs on wide screens. */
  sheetMaxWidth: number;
  /** Resolve a ContentWidth preset or custom number to a pixel maxWidth (or undefined for full). */
  maxContentWidth: (variant?: ContentWidth) => number | undefined;
  /**
   * Inner usable width (in pt/px) inside a Screen with the given ContentWidth and padding.
   * Useful for carousels, galleries, and aspect-ratio media that need a concrete width.
   */
  contentWidth: (variant?: ContentWidth, padded?: boolean) => number;
  /** Recommended column count for ResponsiveGrid. */
  columns: (preset?: GridPreset) => number;
  /** Sensible map height scaled for compact phones, standard phones, and tablets/laptops. */
  mapHeight: (baseHeight?: number) => number;
}

export function resolveMaxContentWidth(variant: ContentWidth = 'default'): number | undefined {
  if (variant === 'full') return undefined;
  if (typeof variant === 'number') return variant;
  return CONTENT_MAX_WIDTH[variant];
}

/** Pure helper computing responsive layout values from viewport dimensions. */
export function getResponsiveLayout(rawWidth: number, rawHeight: number): ResponsiveLayout {
  const width = Math.max(0, Number.isFinite(rawWidth) ? rawWidth : 390);
  const height = Math.max(0, Number.isFinite(rawHeight) ? rawHeight : 844);

  const size: ScreenSize =
    width >= BREAKPOINTS.desktop
      ? 'desktop'
      : width >= BREAKPOINTS.tablet
        ? 'tablet'
        : width <= BREAKPOINTS.compactMax
          ? 'compact'
          : 'phone';

  const isCompact = size === 'compact';
  const isTablet = size === 'tablet';
  const isDesktop = size === 'desktop';
  const isWide = isTablet || isDesktop;
  const isPhone = !isWide;
  const isLandscape = width > height;

  // Keep standard phones identical to spacing.lg (16pt); give 320pt phones a bit more room (12pt)
  // and tablets/laptops comfortable breathing room (24pt).
  const horizontalPadding = isCompact ? spacing.md : isWide ? spacing.xl : spacing.lg;
  const sheetMaxWidth = 540;

  const maxContentWidth = (variant: ContentWidth = 'default') => resolveMaxContentWidth(variant);

  const contentWidth = (variant: ContentWidth = 'default', padded = true) => {
    const cap = resolveMaxContentWidth(variant);
    const outer = cap !== undefined ? Math.min(width, cap) : width;
    const pad = padded ? horizontalPadding * 2 : 0;
    return Math.max(0, outer - pad);
  };

  const columns = (preset: GridPreset = 'cards') => {
    if (preset === 'posts') {
      return isWide ? 2 : 1;
    }
    if (isDesktop) return 3;
    if (isTablet) return 2;
    return 1;
  };

  const mapHeight = (baseHeight = 240) => {
    if (isCompact) return Math.max(150, Math.round(baseHeight * 0.85));
    if (isWide) {
      const scaled = Math.round(baseHeight * 1.35);
      const viewportCap = height > 0 ? Math.round(height * 0.45) : scaled;
      return Math.max(baseHeight, Math.min(scaled, viewportCap));
    }
    return baseHeight;
  };

  return {
    width,
    height,
    size,
    isCompact,
    isPhone,
    isTablet,
    isDesktop,
    isWide,
    isLandscape,
    horizontalPadding,
    sheetMaxWidth,
    maxContentWidth,
    contentWidth,
    columns,
    mapHeight,
  };
}

/** Reactive responsive layout hook that updates on rotation, Split View, and window resize. */
export function useResponsive(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();
  return getResponsiveLayout(width, height);
}
