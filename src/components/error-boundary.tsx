import type { ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';

import { logger } from '@/lib/logger';

import { ErrorState, Screen } from './ui';

/**
 * Route-level error boundary (spec §51). Shows a plain-language message with a retry
 * action and logs the technical error instead of showing it to the user.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    logger.error('Unhandled screen error', error);
  }, [error]);

  return (
    <Screen scroll={false}>
      <ErrorState
        message="This screen ran into a problem. Please try again."
        retry={{ label: 'Try again', onPress: () => void retry() }}
      />
    </Screen>
  );
}
