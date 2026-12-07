import { Stack, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Badge, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { loadInterestCatalog, loadMemberInterests } from '@/features/interests';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function loadMember(id: string) {
  if (!supabase) throw new Error('Backend not configured');
  // RLS returns the row only for verified members of the same university.
  const { data, error } = await supabase
    .from('profiles')
    .select(
      'id, display_name, username, account_type, bio, job_title, graduation_year, avatar_path',
    )
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [catalog, keys] = await Promise.all([loadInterestCatalog(), loadMemberInterests(id)]);
  return { member: data, interests: catalog.filter((i) => keys.includes(i.key)) };
}

export default function MemberScreen() {
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const result = useQuery(
    id ? `member:${id}` : null,
    () => loadMember(id ?? ''),
    'We couldn’t load this profile.',
  );

  if (result.status === 'idle' || result.status === 'loading') return <LoadingState />;
  if (result.status === 'error') {
    return (
      <ErrorState message={result.message} retry={{ label: 'Try again', onPress: result.reload }} />
    );
  }
  if (!result.data) {
    return (
      <EmptyState
        icon="person-outline"
        title="Profile not available"
        message="This member isn’t at your university or their account isn’t verified."
      />
    );
  }
  const { member: m, interests } = result.data;
  return (
    <Screen edges={['left', 'right']}>
      <Stack.Screen options={{ title: m.display_name }} />
      <View style={{ alignItems: 'center', gap: spacing.sm }}>
        <Avatar path={m.avatar_path} name={m.display_name} size={96} />
        <Text variant="heading" align="center">
          {m.display_name}
        </Text>
        {m.username ? <Text color="textMuted">@{m.username}</Text> : null}
        <Badge label={ACCOUNT_TYPE_LABELS[m.account_type]} />
      </View>
      {m.job_title || m.graduation_year || m.bio ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            {m.job_title ? <Text>{m.job_title}</Text> : null}
            {m.graduation_year ? <Text color="textMuted">Class of {m.graduation_year}</Text> : null}
            {m.bio ? <Text>{m.bio}</Text> : null}
          </View>
        </Card>
      ) : null}
      {interests.length ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">Interests</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {interests.map((i) => (
              <Badge key={i.key} label={i.label} tone="neutral" />
            ))}
          </View>
        </View>
      ) : null}
    </Screen>
  );
}
