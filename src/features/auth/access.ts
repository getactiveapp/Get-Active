import type { SessionStatus } from './session-provider';
import type { VerificationStatus } from '@/types/database';

/**
 * Which part of the app a person may use. Pure so routing is unit-tested.
 *
 *   auth      signed out (or backend unconfigured) → welcome / sign-in / sign-up
 *   recovery  signed in from a password-reset link → set a new password only
 *   account   signed in but not verified (or profile not loaded) → account status
 *   app       verified member (or development preview) → tabs
 */
export type Access = 'loading' | 'auth' | 'recovery' | 'account' | 'app';

export type ProfileGate =
  | { status: 'idle' | 'loading' }
  | { status: 'missing' | 'error' }
  | { status: 'ready'; verification: VerificationStatus };

export function resolveAccess(input: {
  status: SessionStatus;
  devPreview: boolean;
  recovery: boolean;
  profile: ProfileGate;
}): Access {
  const { status, devPreview, recovery, profile } = input;
  if (status === 'loading') return 'loading';
  if (status !== 'signed_in') return devPreview ? 'app' : 'auth';
  if (recovery) return 'recovery';
  if (profile.status === 'idle' || profile.status === 'loading') return 'loading';
  if (profile.status === 'ready' && profile.verification === 'verified') return 'app';
  return 'account';
}
