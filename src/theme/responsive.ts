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
  /** Large tablets and iPad landscape: 3 card columns. */
  largeTablet: 1024,
  desktop: 1200,
  /** Wide laptops and desktops: 4 card columns. */
  wideDesktop: 1400,
} as const;

export type ScreenSize = 'compact' | 'phone' | 'tablet' | 'desktop';

/**
 * Every screen and feature stretches edge to edge on every device (Jalen, Dec 29, 2026), so
 * there are no centered max-width columns. Content width only depends on the side padding.
 */
export type GridPreset = 'cards' | 'posts';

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
  /**
   * Inner usable width (in pt/px) across the full screen, minus side padding when padded.
   * Useful for carousels, galleries, and aspect-ratio media that need a concrete width.
   */
  contentWidth: (padded?: boolean) => number;
  /** Recommended column count for ResponsiveGrid. */
  columns: (preset?: GridPreset) => number;
  /** Sensible map height scaled for compact phones, standard phones, and tablets/laptops. */
  mapHeight: (baseHeight?: number) => number;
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
  const contentWidth = (padded = true) => {
    const outer = width;
    const pad = padded ? horizontalPadding * 2 : 0;
    return Math.max(0, outer - pad);
  };

  const columns = (preset: GridPreset = 'cards') => {
    // Cards fill the width with more columns as the screen grows:
    // 1 on phones, 2 on small tablets, 3 on large tablets / iPad landscape, 4 on wide laptops.
    if (preset === 'posts') {
      // Posts are taller and text-heavy, so they grow a little more slowly.
      if (width >= BREAKPOINTS.desktop) return 3;
      return isWide ? 2 : 1;
    }
    if (width >= BREAKPOINTS.wideDesktop) return 4;
    if (width >= BREAKPOINTS.largeTablet) return 3;
    if (isWide) return 2;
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
