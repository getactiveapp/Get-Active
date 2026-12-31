import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Button, Card, Input, Notice, Screen, Text } from '@/components/ui';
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
  | { kind: 'door_code'; error?: string }
  | { kind: 'locating' }
  | { kind: 'verifying' }
  | { kind: 'done'; result: CheckInResult }
  | { kind: 'error'; message: string; noLocation?: boolean; title?: string; settings?: boolean };

/**
 * Verification screen (spec §20 + F-12): takes one fresh high-accuracy fix and asks
 * the database to verify it. When the event requires a door code, prompts for the
 * host's rotating 6-digit code and submits both GPS + code to check_in().
 */
export default function ImHereVerificationScreen() {
  const { colors, spacing } = useTheme();
  const { id, doorCode: doorCodeParam } = useLocalSearchParams<{
    id: string;
    doorCode?: string;
  }>();
  const needsDoorCodeUpfront = doorCodeParam === '1';
  const campus = useCampus();
  const [doorCode, setDoorCode] = useState('');
  const [step, setStep] = useState<Step>(
    needsDoorCodeUpfront ? { kind: 'door_code' } : { kind: 'locating' },
  );
  const started = useRef(false);

  const run = useCallback(
    async (submittedCode?: string) => {
      if (!id) return;
      setStep({ kind: 'locating' });
      try {
        const current = await locationAccess();
        let access = current.access;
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
        const result = await checkIn(
          id,
          fix,
          'app',
          submittedCode !== undefined ? submittedCode : undefined,
        );
        if (result.outcome === 'door_code_required' || result.outcome === 'invalid_door_code') {
          setStep({
            kind: 'door_code',
            error:
              result.outcome === 'invalid_door_code'
                ? 'That code didn’t match. Check the host’s screen for the latest 6 digits.'
                : undefined,
          });
          return;
        }
        setStep({ kind: 'done', result });
      } catch (e) {
        logger.warn('Check-in failed', e);
        setStep({
          kind: 'error',
          message: 'We couldn’t reach Get Active. Check your connection and try again.',
        });
      }
    },
    [id],
  );

  useEffect(() => {
    if (needsDoorCodeUpfront || started.current) return;
    started.current = true;
    void run();
  }, [needsDoorCodeUpfront, run]);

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

  const manualOffered =
    step.kind === 'error' && step.noLocation
      ? 'location_off'
      : step.kind === 'done' &&
          (step.result.outcome === 'low_accuracy' || step.result.outcome === 'invalid_location')
        ? 'no_gps_signal'
        : null;

  const cleanDigits = doorCode.replace(/\D/g, '').slice(0, 6);

  return (
    <Screen scroll>
      <View style={{ gap: spacing.lg, paddingTop: spacing.xl }}>
        {step.kind === 'door_code' ? (
          <View style={{ gap: spacing.md }}>
            <View style={{ alignItems: 'center', gap: spacing.xs }}>
              <Ionicons name="key" size={44} color={colors.brand} />
              <Text variant="heading" style={{ textAlign: 'center' }}>
                Enter today’s door code
              </Text>
              <Text color="textMuted" style={{ textAlign: 'center' }}>
                Ask the host for today’s door code. Enter the 6 digits shown on their screen to
                finish checking in.
              </Text>
            </View>

            {step.error ? (
              <Notice tone="error" title="Try the latest code" message={step.error} />
            ) : null}

            <Card>
              <View style={{ gap: spacing.md }}>
                <Input
                  label="6-digit door code"
                  value={cleanDigits}
                  onChangeText={(t) => setDoorCode(t.replace(/\D/g, '').slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="000000"
                  autoFocus
                  style={{
                    fontSize: 28,
                    fontWeight: '700',
                    letterSpacing: 8,
                    textAlign: 'center',
                    fontVariant: ['tabular-nums'],
                  }}
                />
                <Button
                  label="Verify & Check In"
                  disabled={cleanDigits.length !== 6}
                  onPress={() => void run(cleanDigits)}
                />
              </View>
            </Card>

            <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
          </View>
        ) : step.kind === 'locating' || step.kind === 'verifying' ? (
          <View style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl }}>
            <ActivityIndicator size="large" color={colors.brand} />
            <Text variant="subheading">
              {step.kind === 'locating' ? 'Confirming your location…' : 'Checking you in…'}
            </Text>
            <Text color="textMuted" style={{ textAlign: 'center' }}>
              {step.kind === 'locating'
                ? 'This usually takes a few seconds.'
                : 'Verifying your attendance with Get Active.'}
            </Text>
          </View>
        ) : (
          <View style={{ alignItems: 'center', gap: spacing.md }}>
            <Ionicons
              name={ok ? 'checkmark-circle' : 'alert-circle'}
              size={64}
              color={ok ? colors.success : colors.danger}
            />
            <Text variant="heading" style={{ textAlign: 'center' }}>
              {step.kind === 'error' ? (step.title ?? 'Couldn’t check you in') : msg?.title}
            </Text>
            <Text color="textMuted" style={{ textAlign: 'center' }}>
              {step.kind === 'error' ? step.message : msg?.message}
            </Text>
            {ok && step.kind === 'done' && step.result.checkedInAt ? (
              <Text variant="caption" color="textMuted">
                Checked in at {formatEventTime(new Date(step.result.checkedInAt), campus.timeZone)}
              </Text>
            ) : null}

            <View style={{ width: '100%', gap: spacing.sm, marginTop: spacing.md }}>
              {step.kind === 'error' && step.settings ? (
                <Button label="Open Settings" onPress={() => void openAppSettings()} />
              ) : null}
              {retryable ? (
                <Button
                  label="Try again"
                  onPress={() => void run(cleanDigits.length === 6 ? cleanDigits : undefined)}
                />
              ) : null}
              {manualOffered && id ? (
                <Button
                  label="Check in without location"
                  variant="outline"
                  onPress={() =>
                    router.replace(`/events/${id}/manual-check-in?reason=${manualOffered}`)
                  }
                />
              ) : null}
              <Button
                label={ok ? 'Done' : 'Back to event'}
                variant={ok ? 'primary' : 'ghost'}
                onPress={() => router.back()}
              />
            </View>
          </View>
        )}
      </View>
    </Screen>
  );
}
