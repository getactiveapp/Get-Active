import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Button, Screen, Text } from '@/components/ui';
import {
  checkIn,
  currentFix,
  locationAccess,
  outcomeMessage,
  requestLocationAccess,
  type CheckInResult,
} from '@/features/attendance';
import { formatEventTime, useCampus } from '@/features/events';
import { openAppSettings } from '@/features/safety/device';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

type Step =
  | { kind: 'locating' }
  | { kind: 'verifying' }
  | { kind: 'done'; result: CheckInResult }
  | { kind: 'error'; message: string; noLocation?: boolean; title?: string; settings?: boolean };

/**
 * Verification screen (spec §20): takes one fresh high-accuracy fix and asks the
 * database to verify it. Nothing is recorded unless the database says verified.
 */
export default function ImHereVerificationScreen() {
  const { colors, spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const [step, setStep] = useState<Step>({ kind: 'locating' });
  const started = useRef(false);

  const run = useCallback(async () => {
    if (!id) return;
    setStep({ kind: 'locating' });
    try {
      const current = await locationAccess();
      let access = current.access;
      // Opened straight from a notification or link: ask here instead of sending the member back.
      if (access !== 'granted' && access !== 'services_off' && current.canAskAgain) {
        access = await requestLocationAccess();
      }
      if (access !== 'granted') {
        const blocked = access !== 'services_off' && !(await locationAccess()).canAskAgain;
        setStep({
          kind: 'error',
          title: 'Location is off',
          message:
            access === 'services_off'
              ? 'Location is turned off on this phone. Turn it on in your phone’s settings, then try again.'
              : blocked
                ? 'Location is blocked for Get Active. Allow it in Settings, then try again.'
                : 'Allow location for Get Active to use I’m Here.',
          noLocation: true,
          settings: access === 'services_off' || blocked,
        });
        return;
      }
      let fix;
      try {
        fix = await currentFix();
      } catch (e) {
        logger.warn('Reading location failed', e);
        setStep({
          kind: 'error',
          message:
            'We couldn’t read your location on this phone. Make sure Location is on and set to high accuracy, then try again.',
          noLocation: true,
        });
        return;
      }
      setStep({ kind: 'verifying' });
      const result = await checkIn(id, fix);
      setStep({ kind: 'done', result });
    } catch (e) {
      logger.warn('Check-in failed', e);
      setStep({
        kind: 'error',
        message: 'We couldn’t reach Get Active. Check your connection and try again.',
      });
    }
  }, [id]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, [run]);

  const ok =
    step.kind === 'done' &&
    (step.result.outcome === 'verified' || step.result.outcome === 'already_checked_in');
  const msg = step.kind === 'done' ? outcomeMessage(step.result) : null;
  const retryable =
    step.kind === 'error' ||
    (step.kind === 'done' &&
      ['outside_area', 'low_accuracy', 'invalid_location', 'mock_location'].includes(
        step.result.outcome,
      ));

  // Offered only when the phone couldn't give a usable location (never for "too far").
  const manualOffered =
    step.kind === 'error' && step.noLocation
      ? 'location_off'
      : step.kind === 'done' &&
          (step.result.outcome === 'low_accuracy' || step.result.outcome === 'invalid_location')
        ? 'no_gps_signal'
        : null;

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: spacing.md, paddingTop: spacing.xl }}>
        {step.kind === 'locating' || step.kind === 'verifying' ? (
          <>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text variant="subheading" accessibilityLiveRegion="polite">
              {step.kind === 'locating' ? 'Checking your location…' : 'Confirming with Get Active…'}
            </Text>
            <Text color="textMuted" style={{ textAlign: 'center' }}>
              Hold on a moment. Only your distance from the venue is saved, not where you are.
            </Text>
          </>
        ) : (
          <>
            <Ionicons
              name={ok ? 'checkmark-circle' : 'alert-circle'}
              size={72}
              color={ok ? colors.success : colors.danger}
            />
            <Text variant="title" style={{ textAlign: 'center' }} accessibilityRole="header">
              {msg
                ? msg.title
                : step.kind === 'error' && step.title
                  ? step.title
                  : 'Something went wrong'}
            </Text>
            <Text color="textMuted" style={{ textAlign: 'center' }}>
              {msg ? msg.message : step.kind === 'error' ? step.message : ''}
            </Text>
            {ok && step.kind === 'done' && step.result.checkedInAt ? (
              <Text variant="bodyStrong">
                Checked in at {formatEventTime(new Date(step.result.checkedInAt), campus.timeZone)}
              </Text>
            ) : null}
          </>
        )}
      </View>
      {retryable ? <Button label="Try again" onPress={() => void run()} /> : null}
      {step.kind === 'error' && step.settings ? (
        <Button label="Open Settings" variant="outline" onPress={() => void openAppSettings()} />
      ) : null}
      {manualOffered ? (
        <Button
          label="Check in without location"
          variant="outline"
          onPress={() => router.replace(`/events/${id}/manual-check-in?reason=${manualOffered}`)}
        />
      ) : null}
      {step.kind === 'done' || step.kind === 'error' ? (
        <Button
          label={ok ? 'Back to event' : 'Back'}
          variant={retryable ? 'outline' : 'primary'}
          onPress={() => router.back()}
        />
      ) : null}
    </Screen>
  );
}
