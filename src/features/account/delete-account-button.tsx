import { useState } from 'react';
import { Alert } from 'react-native';

import { Button, Notice } from '@/components/ui';
import { authErrorMessage, deleteMyAccount } from '@/features/auth';
import { logger } from '@/lib/logger';

/**
 * In-app account deletion (App Store Review 5.1.1(v), Google Play account
 * deletion policy). Asks for confirmation, then deletes on the backend.
 *
 * Storage cleanup (avatars, Yard photos, post images) is queued server-side by
 * the BEFORE DELETE ON auth.users trigger (private.queue_account_storage_cleanup)
 * only after delete_my_account() succeeds, so a blocked or failed deletion never
 * destroys a member's photos.
 */
export function DeleteAccountButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await deleteMyAccount();
    } catch (e) {
      logger.error('Account deletion failed', e);
      setError(authErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <>
      {error ? <Notice tone="error" message={error} /> : null}
      <Button
        label="Delete account"
        variant="danger"
        loading={busy}
        accessibilityHint="Permanently deletes your Get Active account and profile."
        onPress={() =>
          Alert.alert(
            'Delete your account?',
            'This permanently deletes your Get Active account, profile and applications. It can’t be undone.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => void run() },
            ],
          )
        }
      />
    </>
  );
}
