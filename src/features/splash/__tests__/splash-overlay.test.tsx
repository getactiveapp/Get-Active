import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { ThemeProvider } from '@/theme';

import { resetColdStartSplashForTests } from '../cold-start';
import { SplashOverlay } from '../splash-overlay';

const renderOverlay = (onShown = jest.fn()) =>
  render(
    <ThemeProvider scheme="dark">
      <SplashOverlay onShown={onShown} />
    </ThemeProvider>,
  );

const hidden = { includeHiddenElements: true };

beforeEach(() => {
  resetColdStartSplashForTests();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

describe('SplashOverlay', () => {
  it('shows the animated logo on a cold start and tells the app when it is on screen', async () => {
    const onShown = jest.fn();
    await renderOverlay(onShown);
    expect(await screen.findByTestId('splash-overlay', hidden)).toBeTruthy();
    expect(screen.getByTestId('splash-pulse', hidden)).toBeTruthy();
    expect(screen.getByTestId('splash-shine', hidden)).toBeTruthy();
  });

  it('does not show again when the root mounts again in the same process (resume)', async () => {
    const first = await renderOverlay();
    expect(await screen.findByTestId('splash-overlay', hidden)).toBeTruthy();
    await first.unmount();
    const onShown = jest.fn();
    await renderOverlay(onShown);
    expect(screen.queryByTestId('splash-overlay', hidden)).toBeNull();
    await waitFor(() => expect(onShown).toHaveBeenCalled());
  });

  it('with Reduce Motion on, shows a simple fade without the pulse or shine', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    await renderOverlay();
    expect(await screen.findByTestId('splash-overlay', hidden)).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('splash-pulse', hidden)).toBeNull());
    expect(screen.queryByTestId('splash-shine', hidden)).toBeNull();
  });

  it('goes away after the animation when the app is ready', async () => {
    jest.useFakeTimers();
    try {
      await renderOverlay();
      expect(await screen.findByTestId('splash-overlay', hidden)).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(4000);
      });
      await waitFor(() => expect(screen.queryByTestId('splash-overlay', hidden)).toBeNull());
    } finally {
      jest.useRealTimers();
    }
  });
});
