import { useEffect } from 'react';
import { AppState } from 'react-native';

import { syncAutoCheckIn } from '@/features/attendance';
import { useSession } from '@/features/auth';
import { logger } from '@/lib/logger';

/**
 * Keeps the phone's watched areas current while someone is signed in: on start and
 * whenever the app comes back to the foreground. Stops watching on sign-out. Renders
 * nothing. Does nothing unless the member turned automatic check-in on.
 */
export function AutoCheckInSync() {
  const { session } = useSession();
  const userId = session?.user.id ?? null;

  useEffect(() => {
    const run = () =>
      void syncAutoCheckIn(userId).catch((e: unknown) =>
        logger.warn('Syncing automatic check-in failed', e),
      );
    run();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    return () => sub.remove();
  }, [userId]);

  return null;
}
