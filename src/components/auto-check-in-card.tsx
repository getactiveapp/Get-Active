import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, View } from 'react-native';

import { Button, Card, Notice, Text } from '@/components/ui';
import {
  backgroundAccess,
  disableAutoCheckIn,
  enableAutoCheckIn,
  isAutoCheckInEnabled,
  type BackgroundAccess,
} from '@/features/attendance';
import { useSession } from '@/features/auth';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

/**
 * The optional "Always" location upgrade (Phase 5): lets the phone check you in when
 * you arrive at an event you're going to. Without it, I'm Here works exactly as before
 * with the button while the app is open. Asked for only when the member chooses it.
 */
export function AutoCheckInCard() {
  const { colors, spacing } = useTheme();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [access, setAccess] = useState<BackgroundAccess>('undetermined');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const read = useCallback(() => {
    if (!userId) return;
    void Promise.all([isAutoCheckInEnabled(userId), backgroundAccess()])
      .then(([on, bg]) => {
        setEnabled(on);
        setAccess(bg.access);
      })
      .catch((e: unknown) => logger.warn('Reading automatic check-in state failed', e));
  }, [userId]);

  useEffect(() => {
    read();
    // Re-read when coming back from the phone's Settings.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });
    return () => sub.remove();
  }, [read]);

  if (!userId || enabled === null) return null;

  async function turnOn() {
    if (!userId) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await enableAutoCheckIn(userId);
      if (result === 'foreground_denied') {
        setMessage('Location is off for Get Active, so automatic check-in stays off.');
      } else if (result === 'background_denied') {
        setMessage(
          'You chose not to allow “Always”, so automatic check-in is off. I’m Here still works with the button while the app is open.',
        );
      }
    } catch (e) {
      logger.warn('Turning on automatic check-in failed', e);
      setMessage('We couldn’t turn it on. Try again in a moment.');
    } finally {
      read();
      setBusy(false);
    }
  }

  async function turnOff() {
    if (!userId) return;
    setBusy(true);
    try {
      await disableAutoCheckIn(userId);
      setMessage(null);
    } catch (e) {
      logger.warn('Turning off automatic check-in failed', e);
      setMessage('We couldn’t turn it off. Try again in a moment.');
    } finally {
      read();
      setBusy(false);
    }
  }

  const on = enabled && access === 'granted';
  const needsPermission = enabled && access !== 'granted';

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
          <Ionicons name="navigate-circle" size={20} color={colors.primary} />
          <Text variant="subheading">Automatic check-in</Text>
          <Text variant="caption" color="textMuted">
            Optional
          </Text>
        </View>
        {on ? (
          <>
            <Text color="textMuted">
              On. When you arrive at an event you’re going to, Get Active checks you in for you,
              even if the app is closed. It uses the same check as the I’m Here button.
            </Text>
            <Button
              label="Turn off"
              variant="outline"
              loading={busy}
              onPress={() => void turnOff()}
            />
          </>
        ) : needsPermission ? (
          <>
            <Text color="textMuted">
              Automatic check-in is on, but your phone’s location isn’t set to “Always” for Get
              Active, so it’s paused. I’m Here still works with the button.
            </Text>
            <Button
              label="Open Settings"
              variant="outline"
              onPress={() => void Linking.openSettings()}
            />
            <Button
              label="Turn off"
              variant="ghost"
              loading={busy}
              onPress={() => void turnOff()}
            />
          </>
        ) : (
          <>
            <Text color="textMuted">
              If you turn this on, Get Active collects your location data to check you in
              automatically when you arrive at an event you’re going to, even when the app is closed
              or not in use. It only watches the venues of events you’re going to, checks once when
              you get there, and never saves where you are, only how far you were from the venue.
              Skip it and you can still tap I’m Here. You can turn it off any time.
            </Text>
            <Button
              label="Turn on automatic check-in"
              variant="outline"
              loading={busy}
              onPress={() => void turnOn()}
            />
          </>
        )}
        {message ? <Notice tone="info" message={message} /> : null}
      </View>
    </Card>
  );
}
