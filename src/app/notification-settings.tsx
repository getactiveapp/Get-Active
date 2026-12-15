import { useCallback, useEffect, useState } from 'react';
import { Fragment, type ReactNode } from 'react';
import { AppState, Linking, View } from 'react-native';

import { Chip } from '@/components/chip';
import { Toggle } from '@/components/toggle';

import { Button, Card, ErrorState, LoadingState, Notice, Screen, Text } from '@/components/ui';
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
import {
  PushSetupError,
  QUIET_END_CHOICES,
  QUIET_START_CHOICES,
  devicePushState,
  disablePushOnDevice,
  enablePushOnDevice,
  formatClock,
  isPushEnabledFor,
  loadPushSettings,
  savePushSettings,
  setPushPreference,
  type DevicePushState,
  type PushSettings,
} from '@/features/push';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { NotificationCategory } from '@/types/database';

const DEVICE_COPY: Record<DevicePushState, { title: string; message: string }> = {
  on: { title: 'On for this phone', message: 'Get Active notifications also arrive as pushes.' },
  off: {
    title: 'Off for this phone',
    message: 'Turn on push to get notifications even when the app is closed.',
  },
  blocked: {
    title: 'Blocked in your phone’s settings',
    message: 'Allow notifications for Get Active in your phone’s settings to get pushes.',
  },
  unsupported: { title: 'Not available here', message: 'Push notifications work on phones.' },
  not_configured: {
    title: 'Not available in this build yet',
    message:
      'This version of the app isn’t connected to the push service yet. You still get everything in the app.',
  },
};

/** Spec §32: user-controlled notification preferences, in the app and as pushes (Phase 12). */
export default function NotificationSettingsScreen() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const userId = profile.status === 'ready' ? profile.profile.id : null;
  const prefs = useQuery(
    userId ? `prefs:${userId}` : null,
    async () => {
      const [categories, reminderTimes, push] = await Promise.all([
        loadPreferences(),
        loadReminderTimes(),
        loadPushSettings(),
      ]);
      return { categories, reminderTimes, push };
    },
    'We couldn’t load your settings.',
  );
  const [reminderOverride, setReminderOverride] = useState<ReminderMinutes[] | null>(null);
  const [savingReminders, setSavingReminders] = useState(false);
  const [overrides, setOverrides] = useState<Partial<Record<NotificationCategory, boolean>>>({});
  const [pushOverrides, setPushOverrides] = useState<
    Partial<Record<NotificationCategory, boolean>>
  >({});
  const [settingsOverride, setSettingsOverride] = useState<PushSettings | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<DevicePushState | null>(null);
  const [deviceBusy, setDeviceBusy] = useState(false);

  const refreshDevice = useCallback(() => {
    devicePushState()
      .then(setDevice)
      .catch((e: unknown) => {
        logger.warn('Reading push permission failed', e);
        setDevice('unsupported');
      });
  }, []);

  useEffect(() => {
    refreshDevice();
    // Coming back from the phone's settings may have changed the permission.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refreshDevice();
    });
    return () => sub.remove();
  }, [refreshDevice]);

  if (prefs.status === 'idle' || prefs.status === 'loading') return <LoadingState />;
  if (prefs.status === 'error') {
    return (
      <ErrorState message={prefs.message} retry={{ label: 'Try again', onPress: prefs.reload }} />
    );
  }

  const pushSettings = settingsOverride ?? prefs.data.push;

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

  async function togglePush(category: NotificationCategory, enabled: boolean) {
    if (!userId) return;
    setError(null);
    setSaving(`push:${category}`);
    setPushOverrides((o) => ({ ...o, [category]: enabled }));
    try {
      await setPushPreference(userId, category, enabled);
    } catch (e) {
      logger.warn('Saving push preference failed', e);
      setPushOverrides((o) => ({ ...o, [category]: !enabled }));
      setError(authErrorMessage(e));
    } finally {
      setSaving(null);
    }
  }

  async function updateSettings(next: PushSettings) {
    if (!userId) return;
    const previous = pushSettings;
    setError(null);
    setSaving('settings');
    setSettingsOverride(next);
    try {
      await savePushSettings(userId, next);
    } catch (e) {
      logger.warn('Saving push settings failed', e);
      setSettingsOverride(previous);
      setError(authErrorMessage(e));
    } finally {
      setSaving(null);
    }
  }

  async function turnOnDevice() {
    setError(null);
    setDeviceBusy(true);
    try {
      setDevice(await enablePushOnDevice());
    } catch (e) {
      logger.warn('Turning on push failed', e);
      setError(e instanceof PushSetupError ? e.message : authErrorMessage(e));
    } finally {
      setDeviceBusy(false);
    }
  }

  async function turnOffDevice() {
    setError(null);
    setDeviceBusy(true);
    try {
      await disablePushOnDevice();
      setDevice('off');
    } catch (e) {
      logger.warn('Turning off push failed', e);
      setError(authErrorMessage(e));
    } finally {
      setDeviceBusy(false);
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

  const copy = device ? DEVICE_COPY[device] : null;
  const pushUsable = pushSettings.push_enabled;

  return (
    <Screen edges={['left', 'right']}>
      <Text color="textMuted">
        Choose what reaches you in Get Active and as pushes on your phone. Pushes never include your
        location.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}

      <Card style={{ gap: spacing.md }}>
        <Text variant="subheading">Push notifications</Text>
        {copy ? (
          <View style={{ gap: spacing.xs }} accessibilityLabel={`This phone: ${copy.title}`}>
            <Text variant="bodyStrong">{copy.title}</Text>
            <Text variant="caption" color="textMuted">
              {copy.message}
            </Text>
          </View>
        ) : null}
        {device === 'off' ? (
          <Button
            label="Turn on push for this phone"
            loading={deviceBusy}
            onPress={() => void turnOnDevice()}
          />
        ) : null}
        {device === 'blocked' ? (
          <Button
            label="Open phone settings"
            variant="outline"
            onPress={() => void Linking.openSettings()}
          />
        ) : null}
        {device === 'on' ? (
          <Button
            label="Turn off push for this phone"
            variant="outline"
            loading={deviceBusy}
            onPress={() => void turnOffDevice()}
          />
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1, gap: spacing.xs }}>
            <Text variant="bodyStrong">Pushes on all my phones</Text>
            <Text variant="caption" color="textMuted">
              Off keeps everything in the app only.
            </Text>
          </View>
          <Toggle
            label="Pushes on all my phones"
            value={pushSettings.push_enabled}
            disabled={saving === 'settings'}
            onValueChange={(v) => void updateSettings({ ...pushSettings, push_enabled: v })}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1, gap: spacing.xs }}>
            <Text variant="bodyStrong">Quiet hours</Text>
            <Text variant="caption" color="textMuted">
              No pushes overnight (campus time). They arrive when quiet hours end; reminders that
              would be late stay in the app.
            </Text>
          </View>
          <Toggle
            label="Quiet hours"
            value={pushSettings.quiet_hours_enabled}
            disabled={saving === 'settings' || !pushUsable}
            onValueChange={(v) => void updateSettings({ ...pushSettings, quiet_hours_enabled: v })}
          />
        </View>
        {pushSettings.quiet_hours_enabled ? (
          <View style={{ gap: spacing.sm, paddingLeft: spacing.md }}>
            <Text variant="label">From</Text>
            <View
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
              accessibilityLabel="Quiet hours start"
            >
              {QUIET_START_CHOICES.map((t) => (
                <Chip
                  key={t}
                  role="radio"
                  label={formatClock(t)}
                  selected={pushSettings.quiet_start === t}
                  disabled={saving === 'settings'}
                  onPress={() => void updateSettings({ ...pushSettings, quiet_start: t })}
                />
              ))}
            </View>
            <Text variant="label">Until</Text>
            <View
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
              accessibilityLabel="Quiet hours end"
            >
              {QUIET_END_CHOICES.map((t) => (
                <Chip
                  key={t}
                  role="radio"
                  label={formatClock(t)}
                  selected={pushSettings.quiet_end === t}
                  disabled={saving === 'settings'}
                  onPress={() => void updateSettings({ ...pushSettings, quiet_end: t })}
                />
              ))}
            </View>
          </View>
        ) : null}
      </Card>

      <Text variant="subheading">What you hear about</Text>
      {NOTIFICATION_CATEGORIES.map((c) => {
        const inApp = overrides[c.category] ?? isCategoryEnabled(c.category, prefs.data.categories);
        const push =
          pushOverrides[c.category] ?? isPushEnabledFor(c.category, prefs.data.categories);
        return (
          <Fragment key={c.category}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <View style={{ flex: 1, gap: spacing.xs }}>
                <Text variant="bodyStrong">{c.label}</Text>
                <Text variant="caption" color="textMuted">
                  {c.description}
                </Text>
              </View>
              <View style={{ gap: spacing.xs, alignItems: 'flex-end' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                  <Text variant="caption" color="textMuted">
                    In app
                  </Text>
                  <Toggle
                    label={c.label}
                    value={inApp}
                    locked={c.locked === true}
                    disabled={saving === c.category}
                    onValueChange={(v) => void toggle(c.category, v)}
                  />
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                  <Text variant="caption" color="textMuted">
                    Push
                  </Text>
                  <Toggle
                    label={`${c.label} push`}
                    value={pushUsable && inApp && push}
                    disabled={saving === `push:${c.category}` || !pushUsable || !inApp}
                    onValueChange={(v) => void togglePush(c.category, v)}
                  />
                </View>
              </View>
            </View>
            {c.category === 'event_reminders' ? reminderPicker : null}
          </Fragment>
        );
      })}
    </Screen>
  );
}
