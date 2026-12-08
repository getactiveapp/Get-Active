import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Avatar } from '@/components/avatar';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { formatDistance, listEventAttendance, revokeAttendance } from '@/features/attendance';
import { authErrorMessage } from '@/features/auth';
import { formatEventDay, formatEventTime, getEvent, useCampus } from '@/features/events';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function load(id: string) {
  const [event, rows] = await Promise.all([getEvent(id), listEventAttendance(id)]);
  return { event, rows };
}

/** Who checked in (hosts, and staff with attendance.view_university). RLS decides. */
export default function EventAttendanceScreen() {
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const data = useQuery(
    id ? `event-attendance:${id}` : null,
    () => load(id ?? ''),
    'We couldn’t load attendance.',
    { keepPrevious: true },
  );
  const [voiding, setVoiding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (campus.loading || data.status === 'loading' || data.status === 'idle')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { event, rows } = data.data;
  if (!event) {
    return (
      <EmptyState
        icon="calendar-outline"
        title="Event not available"
        message="It may have been removed."
      />
    );
  }
  // Only University Admins hold roles.manage; revoke_attendance checks it again.
  const canVoid = permissions.has('roles.manage');
  const tz = campus.timeZone;
  const verified = rows.filter((r) => r.status === 'verified').length;
  const pending = rows.filter((r) => r.status === 'pending').length;

  async function confirmVoid(attendanceId: string) {
    setBusy(true);
    setError(null);
    try {
      await revokeAttendance(attendanceId, reason);
      setVoiding(null);
      setReason('');
      data.reload();
    } catch (e) {
      logger.warn('Voiding check-in failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <Text variant="subheading">{event.title}</Text>
      <Text variant="bodyStrong">
        {verified} checked in · {event.going_count}{' '}
        {event.registration_required ? 'registered' : 'going'}
      </Text>
      {pending > 0 ? (
        <Notice
          tone="info"
          title={`${pending} unverified`}
          message="These people had no usable location and sent their details instead. They count only once a University Admin approves them. Hosts can’t approve or remove check-ins."
        />
      ) : null}
      <Text variant="caption" color="textMuted">
        Verified check-ins are confirmed by location when people tap I’m Here (or arrive, if they
        turned on automatic check-in). Only their distance from the centre is kept, not where they
        were.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      {rows.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title="No check-ins yet"
          message="Verified I’m Here check-ins show up here."
        />
      ) : null}
      {rows.map((r) => (
        <Card key={r.id}>
          <View style={{ gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <Avatar
                path={r.attendee?.avatar_path ?? null}
                name={r.attendee?.display_name ?? 'Member'}
                size={40}
              />
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <Text variant="bodyStrong">{r.attendee?.display_name ?? 'Member'}</Text>
                <Text variant="caption" color="textMuted">
                  {formatEventDay(new Date(r.checked_in_at), tz)} at{' '}
                  {formatEventTime(new Date(r.checked_in_at), tz)}
                  {r.method === 'manual' || r.distance_m === null || r.accuracy_m === null
                    ? ' · no location'
                    : ` · ${formatDistance(r.distance_m)} from centre (±${formatDistance(r.accuracy_m)})${
                        r.method === 'background' ? ' · automatic' : ''
                      }`}
                </Text>
                {r.method === 'manual' && r.manual_full_name ? (
                  <Text variant="caption" color="textMuted">
                    Entered by hand: {r.manual_full_name}, class of {r.manual_class_year}
                  </Text>
                ) : null}
              </View>
              <Badge
                label={
                  r.status === 'verified'
                    ? r.method === 'manual'
                      ? 'Approved'
                      : 'Verified'
                    : r.status === 'pending'
                      ? 'Unverified'
                      : 'Removed'
                }
                tone={
                  r.status === 'verified' ? 'green' : r.status === 'pending' ? 'yellow' : 'neutral'
                }
              />
            </View>
            {r.status === 'revoked' && r.revoke_reason ? (
              <Text variant="caption" color="textMuted">
                Removed: {r.revoke_reason}
              </Text>
            ) : null}
            {canVoid && r.status === 'verified' ? (
              voiding === r.id ? (
                <>
                  <Input
                    label="Reason (shared with the member)"
                    value={reason}
                    onChangeText={setReason}
                    maxLength={300}
                  />
                  <Button
                    label="Remove check-in"
                    variant="danger"
                    loading={busy}
                    disabled={reason.trim().length < 3}
                    onPress={() => void confirmVoid(r.id)}
                  />
                  <Button label="Keep" variant="ghost" onPress={() => setVoiding(null)} />
                </>
              ) : (
                <Button
                  label="Remove check-in…"
                  variant="ghost"
                  size="md"
                  fullWidth={false}
                  onPress={() => {
                    setVoiding(r.id);
                    setReason('');
                  }}
                />
              )
            ) : null}
          </View>
        </Card>
      ))}
    </Screen>
  );
}
