import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { Button, ErrorState, LoadingState, Screen } from '@/components/ui';
import {
  authErrorMessage,
  exchangeCode,
  parseAuthCallback,
  verifyTokenHash,
} from '@/features/auth';
import { logger } from '@/lib/logger';

/**
 * Landing route for links in Supabase Auth emails
 * (getactive[-dev|-preview]://auth-callback). On success the session listener
 * routes onward; recovery links open "Set a new password".
 */
// One attempt per link: auth codes are single-use, so a re-mounted screen must
// reuse the first attempt instead of exchanging the code again.
const attempts = new Map<string, Promise<void>>();

export default function AuthCallbackScreen() {
  const params = useLocalSearchParams<Record<string, string>>();
  const parsed = parseAuthCallback(params);
  const [failure, setFailure] = useState<string | null>(null);

  const key = JSON.stringify(parsed);
  useEffect(() => {
    const callback = parseAuthCallback(JSON.parse(key) as Record<string, string>);
    let run = attempts.get(key) ?? null;
    if (!run && callback.kind === 'code') run = exchangeCode(callback.code);
    else if (!run && callback.kind === 'token_hash') {
      run = verifyTokenHash(callback.tokenHash, callback.type);
    }
    if (!run) return;
    attempts.set(key, run);
    let cancelled = false;
    run.catch((error: unknown) => {
      logger.warn('Auth link failed', error);
      if (!cancelled) setFailure(authErrorMessage(error));
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const message =
    parsed.kind === 'error'
      ? parsed.message
      : parsed.kind === 'invalid'
        ? 'This link is incomplete. Open the latest email from Get Active, or enter the code instead.'
        : failure;

  if (!message) return <LoadingState message="Signing you in…" />;
  return (
    <Screen scroll={false}>
      <ErrorState message={message} />
      <Button
        label="Enter confirmation code"
        variant="outline"
        onPress={() => router.replace('/verify-email')}
      />
      <Button label="Back to sign in" onPress={() => router.replace('/sign-in')} />
    </Screen>
  );
}
