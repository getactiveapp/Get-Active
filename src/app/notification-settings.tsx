import { useState } from 'react';
import { Switch, View } from 'react-native';

import { ErrorState, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  NOTIFICATION_CATEGORIES,
  isCategoryEnabled,
  loadPreferences,
  setPreference,
} from '@/features/notifications';
import { useMyProfile } from '@/features/profile';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { NotificationCategory } from '@/types/database';

/** Spec §32: user-controlled notification preferences (in-app; push arrives in Phase 12). */
export default function NotificationSettingsScreen() {
  const { colors, spacing } = useTheme();
  const profile = useMyProfile();
  const userId = profile.status === 'ready' ? profile.profile.id : null;
  const prefs = useQuery(
    userId ? `prefs:${userId}` : null,
    loadPreferences,
    'We couldn’t load your settings.',
  );
  const [overrides, setOverrides] = useState<Partial<Record<NotificationCategory, boolean>>>({});
  const [saving, setSaving] = useState<NotificationCategory | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (prefs.status === 'idle' || prefs.status === 'loading') return <LoadingState />;
  if (prefs.status === 'error') {
    return (
      <ErrorState message={prefs.message} retry={{ label: 'Try again', onPress: prefs.reload }} />
    );
  }

  async function toggle(category: NotificationCategory, enabled: boolean) {
    if (!userId) return;
    setError(null);
    setSaving(category);
    setOverrides((o) => ({ ...o, [category]: enabled }));
    try {
      await setPreference(userId, category, enabled);
    } catch (e) {
      logger.warn('Saving notification preference failed', e);
      setOverrides((o) => ({ ...o, [category]: !enabled }));
      setError(authErrorMessage(e));
    } finally {
      setSaving(null);
    }
  }

  return (
    <Screen edges={['left', 'right']}>
      <Text color="textMuted">
        Choose what appears in your Get Active notifications. Event, attendance, post and HYPE MAN
        notifications start arriving as those features launch; your choices apply then.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      {NOTIFICATION_CATEGORIES.map((c) => {
        const value = overrides[c.category] ?? isCategoryEnabled(c.category, prefs.data);
        return (
          <View
            key={c.category}
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
          >
            <View style={{ flex: 1, gap: spacing.xs }}>
              <Text variant="bodyStrong">{c.label}</Text>
              <Text variant="caption" color="textMuted">
                {c.description}
              </Text>
            </View>
            <Switch
              accessibilityLabel={c.label}
              accessibilityHint={c.locked ? 'Always on' : undefined}
              value={value}
              disabled={c.locked === true || saving === c.category}
              onValueChange={(v) => void toggle(c.category, v)}
              trackColor={{ true: colors.primary, false: colors.border }}
            />
          </View>
        );
      })}
    </Screen>
  );
}
