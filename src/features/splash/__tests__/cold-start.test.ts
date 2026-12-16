import { describe, expect, it } from '@jest/globals';

import { claimColdStartSplash, resetColdStartSplashForTests } from '../cold-start';

describe('cold-start splash flag', () => {
  it('plays on the first launch of the process only', () => {
    resetColdStartSplashForTests();
    expect(claimColdStartSplash()).toBe(true);
    // Coming back from the background, or the root layout mounting again, never replays it.
    expect(claimColdStartSplash()).toBe(false);
    expect(claimColdStartSplash()).toBe(false);
  });

  it('plays again after a fresh process start', () => {
    resetColdStartSplashForTests();
    expect(claimColdStartSplash()).toBe(true);
  });
});
