import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Linking, View } from 'react-native';

import { AutoCheckInCard } from '@/components/auto-check-in-card';
import { Button, Card, Notice, Text } from '@/components/ui';
import {
  checkInWindow,
  formatDistance,
  locationAccess,
  MAX_ACCURACY_M,
  proximity,
  requestLocationAccess,
  watchFix,
  type Fix,
  type LocationAccess,
  type ManualReason,
} from '@/features/attendance';
import { formatEventTime } from '@/features/events';
import { logger } from '@/lib/logger';
import { useNow } from '@/lib/use-now';
import { useTheme } from '@/theme';
import type { Event, EventAttendance, EventGeofence } from '@/types/database';

export interface ImHereCardProps {
  event: Event;
  fence: EventGeofence | null;
  attendance: EventAttendance | null;
  registered: boolean;
  timeZone: string;
}

/**
 * I'm Going → I'm Here (spec §20). Shown to members who can record attendance.
 * While the check-in window is open and location is allowed, the phone's
 * foreground location is watched so the button turns on inside the area. The
 * database re-checks everything when the member taps it.
 */
export function ImHereCard({ event, fence, attendance, registered, timeZone }: ImHereCardProps) {
  const { colors, spacing } = useTheme();
  const now = useNow(15_000);
  const window = fence ? checkInWindow(event, fence, now) : null;
  const open = window?.state === 'open' && registered && !attendance;
  const [access, setAccess] = useState<LocationAccess | null>(null);
  const [canAsk, setCanAsk] = useState(true);
  const [fix, setFix] = useState<Fix | null>(null);
  const [watchFailed, setWatchFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Permission state, re-read when the app comes back (e.g. from Settings).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const read = () =>
      void locationAccess()
        .then((r) => {
          if (!alive) return;
          setAccess(r.access);
          setCanAsk(r.canAskAgain);
        })
        .catch((e: unknown) => logger.warn('Reading location permission failed', e));
    read();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [open]);

  // Foreground watch only while this card is on screen and the window is open.
  useEffect(() => {
    if (!open || access !== 'granted') return;
    let sub: { remove: () => void } | null = null;
    let alive = true;
    watchFix((f) => {
      if (alive) setFix(f);
    })
      .then((s) => {
        if (alive) sub = s;
        else s.remove();
      })
      .catch((e: unknown) => {
        // e.g. Location set to "device only"/off, or no location service on the phone.
        logger.warn('Watching location failed', e);
        if (alive) setWatchFailed(true);
      });
    return () => {
      alive = false;
      sub?.remove();
    };
  }, [open, access, attempt]);

  if (attendance?.status === 'pending') {
    return (
      <Notice
        tone="info"
        title="Check-in sent for review"
        message="You checked in without location. A University Admin will confirm it, and it shows as pending in your attendance history until then."
      />
    );
  }
  if (attendance) {
    return attendance.status === 'verified' ? (
      <Notice
        tone="success"
        title="You’re here ✓"
        message={`Checked in at ${formatEventTime(new Date(attendance.checked_in_at), timeZone)}. It’s in your attendance history.`}
      />
    ) : (
      <Notice
        tone="error"
        title="Check-in removed"
        message={attendance.revoke_reason || 'A University Admin removed this check-in.'}
      />
    );
  }
  if (!fence || !window || window.state === 'ended') return null;

  const title = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
      <Ionicons name="location" size={20} color={colors.brand} />
      <Text variant="subheading">I’m Here</Text>
    </View>
  );

  if (!registered) {
    return (
      <Card>
        <View style={{ gap: spacing.xs }}>
          {title}
          <Text color="textMuted">
            Tap I’m Going first. At the event, use I’m Here to record your attendance.
          </Text>
        </View>
      </Card>
    );
  }

  if (window.state === 'not_open') {
    return (
      <View style={{ gap: spacing.md }}>
        <Card>
          <View style={{ gap: spacing.xs }}>
            {title}
            <Text color="textMuted">
              Opens at {formatEventTime(window.opensAt, timeZone)}
              {fence.opens_minutes_before > 0
                ? ` (${fence.opens_minutes_before} minutes before the start)`
                : ' when the event starts'}
              . Be within {formatDistance(fence.radius_m)} of the venue.
            </Text>
          </View>
        </Card>
        <AutoCheckInCard />
      </View>
    );
  }

  let status: string;
  let eligible = false;
  // Set when the phone can't give a usable location: offers the manual form.
  let manualReason: ManualReason | null = null;
  let action: { label: string; onPress: () => void } | null = null;
  if (access === null) {
    status = 'Checking location access…';
  } else if (access === 'undetermined' || (access === 'denied' && canAsk)) {
    status =
      'Get Active uses your location only while this screen is open, to confirm you’re at the event. Your exact location isn’t saved.';
    action = {
      label: 'Allow location',
      onPress: () =>
        void requestLocationAccess()
          .then(setAccess)
          .catch((e: unknown) => logger.warn('Location request failed', e)),
    };
  } else if (access === 'denied') {
    status =
      'Location is off for Get Active. Turn it on in Settings (While Using the App) to use I’m Here.';
    action = { label: 'Open Settings', onPress: () => void Linking.openSettings() };
    manualReason = 'permission_denied';
  } else if (access === 'services_off') {
    status = 'Location Services are off on this phone. Turn them on to use I’m Here.';
    manualReason = 'location_off';
  } else if (watchFailed && !fix) {
    manualReason = 'location_off';
    status =
      'We couldn’t read your location on this phone. Make sure Location is on and set to high accuracy, then try again.';
    action = {
      label: 'Try again',
      onPress: () => {
        setWatchFailed(false);
        setAttempt((n) => n + 1);
      },
    };
  } else if (!fix) {
    status = 'Finding your location…';
  } else {
    const p = proximity(fix, fence);
    if (p.state === 'inside') {
      eligible = true;
      status = `You’re at the event (about ${formatDistance(p.distance)} from the centre).`;
    } else if (p.state === 'outside') {
      status = `You’re about ${formatDistance(p.distance)} away. I’m Here turns on within ${formatDistance(fence.radius_m)}.`;
    } else if (p.state === 'mock_location') {
      status = 'Your phone is reporting a simulated location. Turn off mock locations to check in.';
    } else {
      status = `Waiting for a more precise GPS signal${p.accuracy !== null ? ` (now ±${formatDistance(p.accuracy)}, needs ±${MAX_ACCURACY_M} m)` : ''}. Step outside or near a window.`;
      manualReason = 'no_gps_signal';
    }
  }

  return (
    <View style={{ gap: spacing.md }}>
      <Card>
        <View style={{ gap: spacing.sm }}>
          {title}
          <Text color="textMuted" accessibilityLiveRegion="polite">
            {status}
          </Text>
          {eligible ? (
            <>
              {event.require_door_code ? (
                <Text variant="caption" color="textMuted">
                  Ask the host for today’s 6-digit door code when you arrive.
                </Text>
              ) : null}
              <Button
                label={event.require_door_code ? 'Enter door code & check in' : 'I’m Here'}
                accessibilityHint="Confirms your location and records your attendance"
                leftIcon={<Ionicons name="checkmark-circle" size={20} color={colors.onPrimary} />}
                onPress={() =>
                  router.push(
                    event.require_door_code
                      ? `/events/${event.id}/here?doorCode=1`
                      : `/events/${event.id}/here`,
                  )
                }
              />
            </>
          ) : action ? (
            <Button label={action.label} onPress={action.onPress} />
          ) : null}
          {manualReason ? (
            <>
              <Text variant="caption" color="textMuted">
                No location on this phone? You can send your name, class year and student email
                instead. A University Admin reviews it, so it stays pending until they approve.
              </Text>
              <Button
                label="Check in without location"
                variant="ghost"
                onPress={() =>
                  router.push(`/events/${event.id}/manual-check-in?reason=${manualReason}`)
                }
              />
            </>
          ) : null}
        </View>
      </Card>
      <AutoCheckInCard />
    </View>
  );
}
