import { useState } from 'react';
import { View } from 'react-native';

import { Avatar } from '@/components/avatar';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { useCampus } from '@/features/events';
import { listBlockedMembers, unblockMember } from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Spec §26: members you blocked. Blocked members aren't told. */
export default function BlockedMembersScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const list = useQuery('blocked', listBlockedMembers, 'We couldn’t load blocked members.', {
    keepPrevious: true,
  });
  const [error, setError] = useState<string | null>(null);

  if (list.status === 'idle' || list.status === 'loading') return <LoadingState />;
  if (list.status === 'error')
    return (
      <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
    );
  if (!list.data.length)
    return (
      <EmptyState
        icon="shield-checkmark-outline"
        title="No one blocked"
        message="Block someone from a post or their profile. You won’t see each other’s posts."
      />
    );

  async function unblock(id: string) {
    setError(null);
    try {
      await unblockMember(id, campus.profile?.id ?? '');
      list.reload();
    } catch (e) {
      logger.warn('Unblock failed', e);
      setError(authErrorMessage(e));
    }
  }

  return (
    <Screen edges={['left', 'right']}>
      {error ? <Notice tone="error" message={error} /> : null}
      {list.data.map((m) => (
        <Card key={m.user_id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Avatar path={m.avatar_path} name={m.display_name} size={40} />
            <Text variant="bodyStrong" style={{ flex: 1 }}>
              {m.display_name}
            </Text>
            <Button
              label="Unblock"
              variant="outline"
              size="md"
              fullWidth={false}
              onPress={() => void unblock(m.user_id)}
            />
          </View>
        </Card>
      ))}
    </Screen>
  );
}
