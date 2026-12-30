import { describe, expect, it } from '@jest/globals';

import { BREAKPOINTS, getResponsiveLayout } from '../responsive';

describe('getResponsiveLayout', () => {
  it('classifies compact phones (< 360pt) like iPhone SE 320x568', () => {
    const layout = getResponsiveLayout(320, 568);
    expect(layout.size).toBe('compact');
    expect(layout.isCompact).toBe(true);
    expect(layout.isPhone).toBe(true);
    expect(layout.isTablet).toBe(false);
    expect(layout.isDesktop).toBe(false);
    expect(layout.isWide).toBe(false);
    expect(layout.isLandscape).toBe(false);
    expect(layout.horizontalPadding).toBe(12);
    expect(layout.columns('cards')).toBe(1);
    expect(layout.columns('posts')).toBe(1);
    expect(layout.contentWidth()).toBe(320 - 24);
    expect(layout.mapHeight(240)).toBe(204);
  });

  it('keeps standard and large phones (393x852) at 16pt padding and 1 column', () => {
    const layout = getResponsiveLayout(393, 852);
    expect(layout.size).toBe('phone');
    expect(layout.isCompact).toBe(false);
    expect(layout.isPhone).toBe(true);
    expect(layout.isWide).toBe(false);
    expect(layout.horizontalPadding).toBe(16);
    expect(layout.columns('cards')).toBe(1);
    expect(layout.columns('posts')).toBe(1);
    expect(layout.contentWidth()).toBe(393 - 32);
    expect(layout.mapHeight(240)).toBe(240);
  });

  it('classifies iPad portrait (820x1180) as tablet with 2 card columns and landscape (1180x820) with 3', () => {
    const portrait = getResponsiveLayout(820, 1180);
    expect(portrait.size).toBe('tablet');
    expect(portrait.isTablet).toBe(true);
    expect(portrait.isWide).toBe(true);
    expect(portrait.isLandscape).toBe(false);
    expect(portrait.horizontalPadding).toBe(24);
    expect(portrait.columns('cards')).toBe(2);
    expect(portrait.columns('posts')).toBe(2);
    expect(portrait.contentWidth()).toBe(820 - 48);
    expect(portrait.contentWidth()).toBe(820 - 48);

    const landscape = getResponsiveLayout(1180, 820);
    expect(landscape.size).toBe('tablet');
    expect(landscape.isLandscape).toBe(true);
    expect(landscape.columns('cards')).toBe(3);
    expect(landscape.contentWidth()).toBe(1180 - 48);
  });

  it('classifies laptop/desktop (1440x900) as desktop with 4 card columns and full-width content', () => {
    const layout = getResponsiveLayout(1440, 900);
    expect(layout.size).toBe('desktop');
    expect(layout.isDesktop).toBe(true);
    expect(layout.isWide).toBe(true);
    expect(layout.isLandscape).toBe(true);
    expect(layout.horizontalPadding).toBe(24);
    expect(layout.columns('cards')).toBe(4);
    expect(layout.columns('posts')).toBe(3);
    expect(layout.contentWidth()).toBe(1440 - 48);
    expect(layout.contentWidth(false)).toBe(1440);
    expect(layout.mapHeight(240)).toBe(324);
  });

  it('adds card columns at the large-tablet and wide-laptop boundaries', () => {
    expect(getResponsiveLayout(1023, 800).columns('cards')).toBe(2);
    expect(getResponsiveLayout(1024, 800).columns('cards')).toBe(3);
    expect(getResponsiveLayout(1399, 900).columns('cards')).toBe(3);
    expect(getResponsiveLayout(1400, 900).columns('cards')).toBe(4);
    expect(getResponsiveLayout(1199, 900).columns('posts')).toBe(2);
    expect(getResponsiveLayout(1200, 900).columns('posts')).toBe(3);
  });

  it('handles exact breakpoint boundaries', () => {
    expect(getResponsiveLayout(BREAKPOINTS.compactMax, 600).size).toBe('compact');
    expect(getResponsiveLayout(BREAKPOINTS.compactMax + 1, 600).size).toBe('phone');
    expect(getResponsiveLayout(BREAKPOINTS.tablet - 1, 900).size).toBe('phone');
    expect(getResponsiveLayout(BREAKPOINTS.tablet, 900).size).toBe('tablet');
    expect(getResponsiveLayout(BREAKPOINTS.desktop - 1, 900).size).toBe('tablet');
    expect(getResponsiveLayout(BREAKPOINTS.desktop, 900).size).toBe('desktop');
  });

  it('clamps invalid or negative dimensions safely', () => {
    const layout = getResponsiveLayout(Number.NaN, -10);
    expect(layout.width).toBe(390);
    expect(layout.height).toBe(0);
    expect(layout.contentWidth()).toBe(390 - 32);
  });
});
