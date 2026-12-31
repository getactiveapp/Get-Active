import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button, ErrorState, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  MAX_INTERESTS,
  groupInterests,
  loadInterestCatalog,
  loadMemberInterests,
  saveMemberInterests,
} from '@/features/interests';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { categoryAccent } from '@/features/events';
import { accentSplash, useTheme } from '@/theme';
import type { Interest } from '@/types/database';

async function load(userId: string) {
  const [catalog, mine] = await Promise.all([loadInterestCatalog(), loadMemberInterests(userId)]);
  return { catalog, mine };
}

function Chip({
  interest,
  selected,
  onPress,
}: {
  interest: Interest;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors, radius, spacing, palette, scheme } = useTheme();
  const splash = accentSplash(categoryAccent(interest.category), scheme);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={interest.label}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
        minHeight: 40,
        justifyContent: 'center',
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderColor: selected ? colors.primary : splash.solid,
        backgroundColor: selected ? colors.primary : pressed ? colors.surfaceAlt : splash.soft,
      })}
    >
      <Text
        variant="bodyStrong"
        style={selected ? { color: palette.neutral[0] } : { color: splash.onSoft }}
      >
        {interest.label}
      </Text>
    </Pressable>
  );
}

function InterestsForm({
  userId,
  catalog,
  mine,
}: {
  userId: string;
  catalog: Interest[];
  mine: string[];
}) {
  const { spacing } = useTheme();
  const [selected, setSelected] = useState<string[]>(mine);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const atLimit = selected.length >= MAX_INTERESTS;

  function toggle(key: string) {
    setError(null);
    setSelected((cur) => {
      if (cur.includes(key)) return cur.filter((k) => k !== key);
      if (cur.length >= MAX_INTERESTS) {
        setError(`You can pick up to ${MAX_INTERESTS}. Remove one to add another.`);
        return cur;
      }
      return [...cur, key];
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await saveMemberInterests(userId, mine, selected);
      router.back();
    } catch (e) {
      logger.warn('Saving interests failed', e);
      setError(authErrorMessage(e));
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']}>
      <Text color="textMuted">
        Pick up to {MAX_INTERESTS}. Get Active uses them to personalize Home and, as they launch,
        event recommendations and Friend Finder. Members at your university can see them on your
        profile.
      </Text>
      <Text variant="caption" color={atLimit ? 'warning' : 'textMuted'}>
        {selected.length}/{MAX_INTERESTS} selected
      </Text>
      {groupInterests(catalog).map((group) => (
        <View key={group.title} style={{ gap: spacing.sm }}>
          <Text variant="subheading">{group.title}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {group.items.map((i) => (
              <Chip
                key={i.key}
                interest={i}
                selected={selected.includes(i.key)}
                onPress={() => toggle(i.key)}
              />
            ))}
          </View>
        </View>
      ))}
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Save interests" loading={saving} onPress={() => void save()} />
    </Screen>
  );
}

export default function InterestsScreen() {
  const profile = useMyProfile();
  const userId = profile.status === 'ready' ? profile.profile.id : null;
  const data = useQuery(
    userId ? `interests:${userId}` : null,
    () => load(userId ?? ''),
    'We couldn’t load interests.',
  );
  if (!userId || data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  return <InterestsForm userId={userId} catalog={data.data.catalog} mine={data.data.mine} />;
}
