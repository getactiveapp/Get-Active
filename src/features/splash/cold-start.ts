/**
 * Splash screen: plays only on a cold start (the app process was not running), never when the
 * app comes back from the background.
 *
 * The flag lives in memory for this JavaScript runtime only. A fresh launch starts a new runtime,
 * so the splash plays again; returning from the background keeps the same runtime, so it doesn't.
 * Nothing is written to storage.
 */
let shown = false;

/** True once per app process: the first call returns true, every later call returns false. */
export function claimColdStartSplash(): boolean {
  if (shown) return false;
  shown = true;
  return true;
}

/** Test helper: pretend the app process just started. */
export function resetColdStartSplashForTests() {
  shown = false;
}
