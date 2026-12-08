import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import {
  Button,
  Card,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { useCampus } from '@/features/events';
import {
  addOfficer,
  getOrganization,
  listOfficers,
  organizationOfficerLimit,
  officerRoleLabel,
  removeOfficer,
} from '@/features/organizations';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function load(id: string) {
  const [org, officers, limits] = await Promise.all([
    getOrganization(id),
    listOfficers(id),
    organizationOfficerLimit(id),
  ]);
  return { org, officers, limits };
}

/** Owners add Active Members as officers who can co-manage the organization. */
export default function OfficersScreen() {
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const data = useQuery(
    id ? `officers:${id}` : null,
    () => load(id ?? ''),
    'We couldn’t load officers.',
    {
      keepPrevious: true,
    },
  );
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (campus.loading || data.status === 'idle' || data.status === 'loading')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { org, officers, limits: maxOfficers } = data.data;
  const userId = campus.profile?.id;
  const isOwner = Boolean(org && (org.owner_id === userId || permissions.has('roles.manage')));

  async function add() {
    if (!org) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await addOfficer(org.id, username);
      setNotice(`Added @${username.trim().replace(/^@/, '')}. They’ve been notified.`);
      setUsername('');
      data.reload();
    } catch (e) {
      logger.warn('Adding officer failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function confirmRemove(officerId: string, name: string) {
    if (!org) return;
    Alert.alert(`Remove ${name}?`, 'They’ll no longer be able to manage this organization.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          setError(null);
          removeOfficer(org.id, officerId)
            .then(data.reload)
            .catch((e: unknown) => {
              logger.warn('Removing officer failed', e);
              setError(authErrorMessage(e));
            });
        },
      },
    ]);
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Text color="textMuted">
        Officers can edit the profile, post, host events for {org?.name ?? 'the organization'}, edit
        or cancel any of its events, see who is going and who checked in, and see its analytics.
        Only the owner adds or removes officers. Officers must be Active Members, Faculty or Staff
        at your university; Faculty and Staff officers are shown as Advisors.
        {org?.kind === 'member'
          ? ` Up to ${maxOfficers} officer${maxOfficers === 1 ? '' : 's'} besides the owner.`
          : ''}
      </Text>
      {officers.map((o) => (
        <Card key={o.user_id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${o.display_name}’s profile`}
              onPress={() => router.push(`/members/${o.user_id}`)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 }}
            >
              <Avatar path={o.avatar_path} name={o.display_name} size={44} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{o.display_name}</Text>
                <Text variant="caption" color="textMuted">
                  {officerRoleLabel(o.role, o.account_type)}
                  {o.username ? ` · @${o.username}` : ''}
                </Text>
              </View>
            </Pressable>
            {isOwner && o.role === 'officer' ? (
              <Button
                label="Remove"
                size="md"
                variant="ghost"
                fullWidth={false}
                onPress={() => confirmRemove(o.user_id, o.display_name)}
              />
            ) : null}
          </View>
        </Card>
      ))}
      {isOwner ? (
        <View style={{ gap: spacing.sm }}>
          <Input
            label="Add an officer by username"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="@username"
          />
          <Button
            label="Add officer"
            loading={busy}
            disabled={!username.trim()}
            onPress={() => void add()}
          />
        </View>
      ) : null}
      {notice ? <Notice tone="success" message={notice} /> : null}
      {error ? <Notice tone="error" message={error} /> : null}
    </Screen>
  );
}
