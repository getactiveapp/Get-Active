import { isBelowMinimum } from './version';

/** Remote settings from public.app_config (migration 8600). */
export interface AppConfig {
  app_locked: boolean;
  gate_title: string | null;
  gate_message: string | null;
  update_title: string | null;
  update_message: string | null;
  min_ios_version: string | null;
  min_ios_build: number | null;
  min_android_version: string | null;
  min_android_build: number | null;
  ios_update_url: string | null;
  android_update_url: string | null;
  /** Decided on the backend from app_owners. Only known for signed-in users. */
  is_owner: boolean;
}

export type GateDecision = 'none' | 'app_locked' | 'update_required';

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const int = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v)
    ? v
    : typeof v === 'string' && /^\d+$/.test(v)
      ? Number(v)
      : null;

/** Validates a config from the server or the cache. Returns null if unusable. */
export function parseAppConfig(raw: unknown): AppConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.app_locked !== 'boolean') return null;
  return {
    app_locked: r.app_locked,
    gate_title: str(r.gate_title),
    gate_message: str(r.gate_message),
    update_title: str(r.update_title),
    update_message: str(r.update_message),
    min_ios_version: str(r.min_ios_version),
    min_ios_build: int(r.min_ios_build),
    min_android_version: str(r.min_android_version),
    min_android_build: int(r.min_android_build),
    ios_update_url: str(r.ios_update_url),
    android_update_url: str(r.android_update_url),
    is_owner: r.is_owner === true,
  };
}

export function parseCachedConfig(text: string | null): AppConfig | null {
  if (!text) return null;
  try {
    return parseAppConfig(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Which gate to show.
 *  - Owners bypass both gates.
 *  - No config ever loaded (offline first launch, server error): let the user in.
 *  - Beta ended wins over the update screen.
 */
export function decideGate(input: {
  config: AppConfig | null;
  isOwner: boolean;
  platform: string;
  currentVersion: string | null | undefined;
  currentBuild: string | number | null | undefined;
}): GateDecision {
  const { config, isOwner, platform } = input;
  if (!config) return 'none';
  if (isOwner || config.is_owner) return 'none';
  if (config.app_locked) return 'app_locked';
  if (platform !== 'ios' && platform !== 'android') return 'none';
  const ios = platform === 'ios';
  const outdated = isBelowMinimum({
    currentVersion: input.currentVersion,
    currentBuild: input.currentBuild,
    minVersion: ios ? config.min_ios_version : config.min_android_version,
    minBuild: ios ? config.min_ios_build : config.min_android_build,
  });
  return outdated ? 'update_required' : 'none';
}

/** Routes that stay reachable while a gate is showing: legal pages, support, and Privacy & safety (data export and account deletion). */
export const GATE_EXEMPT_PATHS = [
  '/legal/privacy',
  '/legal/terms',
  '/legal/refund-policy',
  '/help-support',
  '/privacy-safety',
  '/update-password',
];

export function isGateExemptPath(pathname: string): boolean {
  return GATE_EXEMPT_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'));
}
