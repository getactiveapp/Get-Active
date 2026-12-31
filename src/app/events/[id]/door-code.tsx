import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Button, Card, Notice, Screen, Text } from '@/components/ui';
import { getEventDoorCode, type EventDoorCode } from '@/features/attendance';
import { getEvent } from '@/features/events';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import type { Event } from '@/types/database';

function formatDoorCode(code: string): string {
  const digits = code.replace(/\D/g, '').slice(0, 6);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

/**
 * Host live rotating door code screen (F-12).
 * Fetches a server-generated 6-digit code (45s window) and refreshes automatically
 * as each window expires. Never reads or stores the underlying per-event secret.
 */
export default function EventDoorCodeScreen() {
  const { colors, radius, spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [event, setEvent] = useState<Event | null>(null);
  const [doorCode, setDoorCode] = useState<EventDoorCode | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const expiresAtMs = useRef<number>(0);
  const fetchingRef = useRef(false);

  const loadCode = useCallback(
    async (silent = false) => {
      if (!id || fetchingRef.current) return;
      fetchingRef.current = true;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [ev, dc] = await Promise.all([
          event ? Promise.resolve(event) : getEvent(id),
          getEventDoorCode(id),
        ]);
        if (ev) setEvent(ev);
        setDoorCode(dc);
        const serverMs = new Date(dc.serverNow).getTime();
        const expiryMs = new Date(dc.expiresAt).getTime();
        const remainingMs = Number.isFinite(expiryMs - serverMs)
          ? Math.max(1000, expiryMs - serverMs)
          : dc.secondsRemaining * 1000;
        expiresAtMs.current = Date.now() + remainingMs;
        setSecondsLeft(Math.max(1, Math.ceil(remainingMs / 1000)));
      } catch (e: unknown) {
        logger.warn('Loading event door code failed', e);
        const msg = e instanceof Error ? e.message : '';
        if (msg.includes('GA_DOOR_CODE_OFF')) {
          setError('Door code check-in is turned off for this event. Turn it on in Edit event.');
        } else if (msg.includes('GA_FORBIDDEN')) {
          setError(
            'Only event hosts, authorized organization managers, or Owners can view the live door code.',
          );
        } else {
          setError('We couldn’t load the live door code. Check your connection and try again.');
        }
      } finally {
        fetchingRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [id, event],
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadCode(false);
    }, 0);
    return () => clearTimeout(t);
  }, [loadCode]);

  useEffect(() => {
    if (!doorCode) return;
    const timer = setInterval(() => {
      const rem = Math.ceil((expiresAtMs.current - Date.now()) / 1000);
      if (rem <= 0) {
        setSecondsLeft(0);
        void loadCode(true);
      } else {
        setSecondsLeft(rem);
      }
    }, 500);
    return () => clearInterval(timer);
  }, [doorCode, loadCode]);

  const period = doorCode?.periodSec ?? 45;
  const progress = Math.max(0, Math.min(1, secondsLeft / period));

  return (
    <Screen scroll>
      <View style={{ gap: spacing.lg }}>
        <View style={{ gap: spacing.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
            <Ionicons name="key" size={22} color={colors.brand} />
            <Text variant="heading">Live Door Code</Text>
          </View>
          {event ? (
            <Text color="textMuted">
              {event.title} · {event.location_name}
            </Text>
          ) : null}
        </View>

        {loading && !doorCode ? (
          <Card>
            <View style={{ alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.md }}>
              <ActivityIndicator size="large" color={colors.brand} />
              <Text color="textMuted">Loading live door code…</Text>
            </View>
          </Card>
        ) : error ? (
          <View style={{ gap: spacing.md }}>
            <Notice tone="error" title="Door code unavailable" message={error} />
            <Button label="Try again" onPress={() => void loadCode(false)} />
            <Button label="Back to event" variant="outline" onPress={() => router.back()} />
          </View>
        ) : doorCode ? (
          <Card
            style={{
              borderWidth: 2,
              borderColor: colors.brand,
              paddingVertical: spacing.xl,
              paddingHorizontal: spacing.lg,
            }}
          >
            <View style={{ alignItems: 'center', gap: spacing.md }}>
              <Text
                variant="caption"
                color="textMuted"
                style={{ textTransform: 'uppercase', letterSpacing: 1.5, fontWeight: '700' }}
              >
                Ask attendees to enter
              </Text>

              <Text
                accessibilityRole="header"
                accessibilityLabel={`Door code ${doorCode.code.split('').join(' ')}`}
                style={{
                  fontSize: 52,
                  lineHeight: 60,
                  fontWeight: '800',
                  letterSpacing: 6,
                  color: colors.text,
                  fontVariant: ['tabular-nums'],
                  textAlign: 'center',
                }}
              >
                {formatDoorCode(doorCode.code)}
              </Text>

              <View style={{ width: '100%', gap: spacing.xs, marginTop: spacing.xs }}>
                <View
                  style={{
                    height: 8,
                    width: '100%',
                    borderRadius: radius.pill,
                    backgroundColor: colors.border,
                    overflow: 'hidden',
                  }}
                >
                  <View
                    style={{
                      height: '100%',
                      width: `${Math.round(progress * 100)}%`,
                      backgroundColor: secondsLeft <= 8 ? colors.danger : colors.brand,
                      borderRadius: radius.pill,
                    }}
                  />
                </View>
                <Text
                  variant="bodyStrong"
                  color={secondsLeft <= 8 ? 'danger' : 'textMuted'}
                  style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}
                >
                  {refreshing ? 'Refreshing code…' : `Refreshes in ${secondsLeft}s`}
                </Text>
              </View>
            </View>
          </Card>
        ) : null}

        <Notice
          tone="info"
          title="How rotating door codes work"
          message="Show this screen at the entrance or read the 6 digits aloud. The code rotates every 45 seconds, and the previous code stays valid briefly so nobody gets cut off while typing. Attendees still need to be inside the GPS check-in area."
        />

        <View style={{ gap: spacing.sm }}>
          <Button
            label="Refresh code now"
            variant="outline"
            loading={refreshing}
            onPress={() => void loadCode(true)}
          />
          <Button label="Done" variant="ghost" onPress={() => router.back()} />
        </View>
      </View>
    </Screen>
  );
}
