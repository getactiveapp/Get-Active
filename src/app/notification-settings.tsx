import { useState } from 'react';
import { Fragment, type ReactNode } from 'react';
import { Switch, View } from 'react-native';

import { Chip } from '@/components/chip';

import { ErrorState, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  NOTIFICATION_CATEGORIES,
  REMINDER_CHOICES,
  describeReminders,
  isCategoryEnabled,
  loadPreferences,
  loadReminderTimes,
  saveReminderTimes,
  setPreference,
  type ReminderMinutes,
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
    async () => {
      const [categories, reminderTimes] = await Promise.all([
        loadPreferences(),
        loadReminderTimes(),
      ]);
      return { categories, reminderTimes };
    },
    'We couldn’t load your settings.',
  );
  const [reminderOverride, setReminderOverride] = useState<ReminderMinutes[] | null>(null);
  const [savingReminders, setSavingReminders] = useState(false);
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

  const reminderTimes = reminderOverride ?? prefs.data.reminderTimes;

  async function toggleReminder(minutes: ReminderMinutes) {
    if (!userId) return;
    const previous = reminderTimes;
    const next = previous.includes(minutes)
      ? previous.filter((m) => m !== minutes)
      : [...previous, minutes];
    setError(null);
    setSavingReminders(true);
    setReminderOverride(next);
    try {
      await saveReminderTimes(userId, next);
    } catch (e) {
      logger.warn('Saving reminder times failed', e);
      setReminderOverride(previous);
      setError(authErrorMessage(e));
    } finally {
      setSavingReminders(false);
    }
  }

  const reminderPicker: ReactNode = (
    <View style={{ gap: spacing.sm, paddingLeft: spacing.md }}>
      <Text variant="label">Early reminders</Text>
      <Text variant="caption" color="textMuted">
        Pick any, or none. You’ll hear {describeReminders(reminderTimes)}.
      </Text>
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
        accessibilityLabel="Early reminder times"
      >
        {REMINDER_CHOICES.map((choice) => (
          <Chip
            key={choice.minutes}
            label={choice.label}
            selected={reminderTimes.includes(choice.minutes)}
            disabled={savingReminders}
            onPress={() => void toggleReminder(choice.minutes)}
          />
        ))}
      </View>
    </View>
  );

  return (
    <Screen edges={['left', 'right']}>
      <Text color="textMuted">
        Choose what appears in your Get Active notifications. Event reminders and event changes are
        live now; attendance, post and HYPE MAN notifications start as those features launch.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      {NOTIFICATION_CATEGORIES.map((c) => {
        const value = overrides[c.category] ?? isCategoryEnabled(c.category, prefs.data.categories);
        return (
          <Fragment key={c.category}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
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
            {c.category === 'event_reminders' ? reminderPicker : null}
          </Fragment>
        );
      })}
    </Screen>
  );
}
