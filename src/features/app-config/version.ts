/**
 * Version comparison for the minimum-version check (app lock and minimum version).
 * Pure functions so they are unit-tested.
 */

/** "1.2.3" -> [1, 2, 3]. Returns null when the value isn't a dotted number. */
export function parseVersion(value: string | null | undefined): number[] | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!/^\d+(\.\d+){0,3}$/.test(v)) return null;
  return v.split('.').map((p) => Number.parseInt(p, 10));
}

/** Negative when a < b, 0 when equal, positive when a > b. Null if either is unparseable. */
export function compareVersions(
  a: string | null | undefined,
  b: string | null | undefined,
): number | null {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function parseBuild(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * True when this install is older than the minimum for its platform.
 * Fails open: if a minimum is set but the installed value can't be read, or no
 * minimum is set, the app is not treated as outdated.
 */
export function isBelowMinimum(input: {
  currentVersion: string | null | undefined;
  currentBuild: string | number | null | undefined;
  minVersion: string | null | undefined;
  minBuild: number | null | undefined;
}): boolean {
  const { currentVersion, currentBuild, minVersion, minBuild } = input;
  if (minVersion) {
    const cmp = compareVersions(currentVersion, minVersion);
    if (cmp !== null && cmp < 0) return true;
    // Same version (or version unreadable): fall through to the build check.
    if (cmp !== null && cmp > 0) return false;
  }
  if (minBuild !== null && minBuild !== undefined) {
    const build = parseBuild(currentBuild);
    if (build !== null && build < minBuild) return true;
  }
  return false;
}
