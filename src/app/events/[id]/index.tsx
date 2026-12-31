import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, View } from 'react-native';

import { EventImage } from '@/components/event-image';
import { ImHereCard } from '@/components/im-here-card';
import { LocationMapPreview } from '@/components/maps';
import { LinkedText } from '@/components/linked-text';
import { Toggle } from '@/components/toggle';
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
import { formatDistance, getGeofence, getMyAttendance } from '@/features/attendance';
import { authErrorMessage } from '@/features/auth';
import { myOrganizations } from '@/features/organizations';
import {
  EVENT_LIMITS,
  cancelEvent,
  cancelRegistration,
  categoryLabel,
  deleteDraft,
  eventPhase,
  formatEventWhen,
  getEvent,
  isEventFeatured,
  isPopular,
  isRegistered,
  mapsUrl,
  popularityText,
  publishEvent,
  registerForEvent,
  rsvpLabel,
  setEventFeatured,
  shareEvent,
  spotsLeft,
  useCampus,
} from '@/features/events';
import { loadInterestCatalog } from '@/features/interests';
import { describeReminders, loadReminderTimes } from '@/features/notifications';
import { usePermissions } from '@/features/rbac';
import { linkHost } from '@/lib/links';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useResponsive, useTheme } from '@/theme';

async function load(id: string, userId: string) {
  const [event, registered, catalog, reminderTimes, featured, fence, attendance, managed] =
    await Promise.all([
      getEvent(id),
      isRegistered(id, userId),
      loadInterestCatalog(),
      loadReminderTimes(),
      isEventFeatured(id),
      getGeofence(id),
      getMyAttendance(id, userId),
      myOrganizations(),
    ]);
  return {
    event,
    registered,
    featured,
    fence,
    attendance,
    managedOrgIds: (managed ?? []).map((o) => o.id),
    reminderTimes,
    tags: event ? catalog.filter((i) => event.tags.includes(i.key)) : [],
  };
}

function Row({
  icon,
  children,
}: {
  icon: 'time-outline' | 'location-outline' | 'person-outline';
  children: ReactNode;
}) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
      <Ionicons name={icon} size={20} color={colors.textMuted} style={{ marginTop: 2 }} />
      <View style={{ flex: 1, gap: spacing.xxs }}>{children}</View>
    </View>
  );
}

export default function EventDetailsScreen() {
  const { colors, spacing } = useTheme();
  const { isCompact, isWide, mapHeight } = useResponsive();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const { permissions } = usePermissions();
  const userId = campus.profile?.id ?? null;
  const data = useQuery(
    id && userId ? `event:${id}:${userId}` : null,
    () => load(id ?? '', userId ?? ''),
    'We couldn’t load this event.',
    { keepPrevious: true },
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');

  if (campus.loading || data.status === 'loading' || data.status === 'idle')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { event, registered, featured, fence, attendance, reminderTimes, tags, managedOrgIds } =
    data.data;
  if (!event || !userId) {
    return (
      <EmptyState
        icon="calendar-outline"
        title="Event not available"
        message="It may be a draft, at another university, removed, or not open to your account type."
      />
    );
  }

  const tz = campus.timeZone;
  const phase = eventPhase(event);
  const left = spotsLeft(event);
  const canManage =
    (event.created_by === userId && permissions.has('events.manage_own')) ||
    permissions.has('events.manage_any') ||
    // Officers moderate every event hosted by their organization (migration 2800).
    Boolean(event.organization_id && managedOrgIds.includes(event.organization_id));
  const orgOfficer = Boolean(
    event.organization_id && managedOrgIds.includes(event.organization_id),
  );
  // No new sign-ups while a University Admin reviews reports (the database refuses them too).
  const canRegister = permissions.has('events.register') && !event.under_review_at;
  const canReport = phase !== 'draft' && event.created_by !== userId && !canManage;
  // Only University Admins hold roles.manage; the database enforces featuring itself.
  const canFeature = permissions.has('roles.manage');
  const popularity = popularityText(event);
  const canCheckIn = permissions.has('attendance.check_in');
  const canViewAttendance =
    (event.created_by === userId && permissions.has('attendance.view_own_events')) ||
    (orgOfficer && permissions.has('attendance.view_own_events')) ||
    permissions.has('attendance.view_university');

  async function run(label: string, action: () => Promise<unknown>, after?: () => void) {
    setBusy(label);
    setError(null);
    try {
      await action();
      if (after) after();
      else data.reload();
    } catch (e) {
      logger.warn(`${label} failed`, e);
      setError(authErrorMessage(e));
      data.reload();
    } finally {
      setBusy(null);
    }
  }

  const ev = event;
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload} keyboardAware>
      <EventImage
        path={ev.image_path}
        category={ev.category}
        title={ev.title}
        height={isWide ? 300 : isCompact ? 180 : 220}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        <Badge label={categoryLabel(ev.category)} tone="neutral" />
        {featured ? <Badge label="Featured" tone="brand" /> : null}
        {phase === 'draft' ? <Badge label="Draft" tone="yellow" /> : null}
        {phase === 'cancelled' ? <Badge label="Cancelled" tone="brand" /> : null}
        {phase === 'live' ? <Badge label="Happening now" tone="green" /> : null}
        {phase === 'ended' ? <Badge label="Ended" tone="neutral" /> : null}
        {isPopular(ev) && (phase === 'upcoming' || phase === 'live') ? (
          <Badge label="Popular" tone="orange" />
        ) : null}
        {ev.registration_required ? <Badge label="Registration required" tone="blue" /> : null}
        {ev.alumni_event ? (
          <Badge
            label={
              ev.reunion_class_year
                ? 'Class of ' + ev.reunion_class_year + ' reunion'
                : 'Alumni event'
            }
            tone="brand"
          />
        ) : null}
      </View>
      <Text variant="title">{ev.title}</Text>

      <Card>
        <View style={{ gap: spacing.md }}>
          <Row icon="time-outline">
            <Text variant="bodyStrong">{formatEventWhen(ev.starts_at, ev.ends_at, tz)}</Text>
            <Text variant="caption" color="textMuted">
              Campus time
            </Text>
          </Row>
          <Row icon="location-outline">
            <Text variant="bodyStrong">{ev.location_name}</Text>
            {ev.location_address ? <Text color="textMuted">{ev.location_address}</Text> : null}
            {ev.location_latitude != null && ev.location_longitude != null ? (
              <LocationMapPreview
                testID="event-detail-map"
                point={{ latitude: ev.location_latitude, longitude: ev.location_longitude }}
                label={ev.location_name}
                subtitle={ev.location_address}
                radiusM={fence?.radius_m ?? null}
                height={mapHeight(180)}
                onOpenError={(msg) => setError(msg)}
              />
            ) : fence ? (
              <LocationMapPreview
                testID="event-detail-map"
                point={{ latitude: fence.latitude, longitude: fence.longitude }}
                label={ev.location_name}
                subtitle={ev.location_address}
                radiusM={fence.radius_m}
                height={mapHeight(180)}
                onOpenError={(msg) => setError(msg)}
              />
            ) : (
              <Button
                label="Open in Maps"
                variant="ghost"
                size="md"
                fullWidth={false}
                onPress={() =>
                  void Linking.openURL(mapsUrl(ev, Platform.OS)).catch((e: unknown) => {
                    logger.warn('Opening maps failed', e);
                    setError('We couldn’t open a maps app on this phone.');
                  })
                }
              />
            )}
          </Row>
          <Row icon="person-outline">
            <Text color="textMuted" variant="caption">
              Hosted by
            </Text>
            <Text variant="bodyStrong">{ev.host_name || 'Get Active member'}</Text>
            {ev.organization_id ? (
              <Button
                label="View organization"
                variant="ghost"
                size="md"
                fullWidth={false}
                onPress={() => router.push(`/organizations/${ev.organization_id ?? ''}`)}
              />
            ) : ev.created_by ? (
              <Button
                label="View host"
                variant="ghost"
                size="md"
                fullWidth={false}
                onPress={() => router.push(`/members/${ev.created_by}`)}
              />
            ) : null}
          </Row>
        </View>
      </Card>

      {popularity ? <Text variant="bodyStrong">{popularity}</Text> : null}

      {phase === 'cancelled' ? (
        <Notice
          tone="error"
          title="This event was cancelled"
          message={ev.cancellation_reason || 'The host cancelled this event.'}
        />
      ) : null}
      {phase === 'ended' ? <Notice message="This event has ended." /> : null}
      {ev.under_review_at && phase !== 'cancelled' ? (
        <Notice
          tone="brand"
          title="Under review"
          message={
            canManage
              ? 'Several members reported this event, so it’s hidden from the feed while a University Admin reviews it. People who already signed up still see it. You’ll be told the decision.'
              : 'A University Admin is reviewing this event. It isn’t taking new sign-ups for now.'
          }
        />
      ) : null}

      {phase === 'upcoming' || phase === 'live' ? (
        registered ? (
          <View style={{ gap: spacing.sm }}>
            <Notice
              tone="success"
              title="You’re going"
              message={`We’ll remind you ${describeReminders(reminderTimes)}.`}
            />
            <Button
              label="Reminder settings"
              variant="ghost"
              size="md"
              fullWidth={false}
              onPress={() => router.push('/notification-settings')}
            />
            {attendance ? null : (
              <Button
                label="Can’t go anymore"
                variant="outline"
                loading={busy === 'Cancel RSVP'}
                onPress={() => void run('Cancel RSVP', () => cancelRegistration(ev.id, userId))}
              />
            )}
          </View>
        ) : left === 0 ? (
          <Notice message="This event is full." />
        ) : canRegister ? (
          <Button
            label={rsvpLabel(ev)}
            loading={busy === 'Register'}
            onPress={() => void run('Register', () => registerForEvent(ev, userId))}
          />
        ) : null
      ) : null}

      {canCheckIn && (phase === 'upcoming' || phase === 'live' || attendance) ? (
        <ImHereCard
          event={ev}
          fence={fence}
          attendance={attendance}
          registered={registered}
          timeZone={tz}
        />
      ) : null}

      {ev.ticket_url && phase !== 'cancelled' && phase !== 'ended' ? (
        <View style={{ gap: spacing.xs }}>
          <Button
            label="Get tickets"
            variant="outline"
            accessibilityHint={`Opens ${linkHost(ev.ticket_url)} in your browser`}
            leftIcon={<Ionicons name="open-outline" size={18} color={colors.text} />}
            onPress={() => {
              const url = ev.ticket_url ?? '';
              void Linking.openURL(url).catch((e: unknown) => {
                logger.warn('Opening the ticket link failed', e);
                setError('We couldn’t open the ticket link on this phone.');
              });
            }}
          />
          <Text variant="caption" color="textMuted">
            Tickets are sold by {linkHost(ev.ticket_url)}, an outside platform. Get Active doesn’t
            handle payments or refunds.
          </Text>
        </View>
      ) : null}

      {ev.description ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="subheading">About</Text>
          <LinkedText onOpenError={() => setError('We couldn’t open that link on this phone.')}>
            {ev.description}
          </LinkedText>
        </View>
      ) : null}
      {tags.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {tags.map((t) => (
            <Badge key={t.key} label={t.label} tone="neutral" />
          ))}
        </View>
      ) : null}

      {error ? <Notice tone="error" message={error} /> : null}

      {phase !== 'draft' ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: spacing.sm,
          }}
        >
          <Button
            label="Share event"
            variant="ghost"
            size="md"
            fullWidth={false}
            leftIcon={<Ionicons name="share-outline" size={18} color={colors.brand} />}
            onPress={() =>
              void shareEvent(ev, tz).catch((e: unknown) => {
                logger.warn('Share failed', e);
                setError('Sharing isn’t available right now.');
              })
            }
          />
          {canReport ? (
            <Button
              label="Report event"
              variant="ghost"
              size="md"
              fullWidth={false}
              leftIcon={<Ionicons name="flag-outline" size={18} color={colors.text} />}
              onPress={() =>
                router.push({
                  pathname: '/report',
                  params: { eventId: ev.id, name: ev.title },
                } as never)
              }
            />
          ) : null}
        </View>
      ) : null}

      {canFeature && (phase === 'upcoming' || phase === 'live' || featured) ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <View style={{ flex: 1, gap: spacing.xxs }}>
              <Text variant="bodyStrong">Feature on Home</Text>
              <Text variant="caption" color="textMuted">
                Featured events lead the Home carousel for everyone who can see them. Admins only;
                changes are recorded in the audit log.
              </Text>
            </View>
            <Toggle
              label="Feature on Home"
              value={featured}
              disabled={busy === 'Feature'}
              onValueChange={(v) => void run('Feature', () => setEventFeatured(ev, v))}
            />
          </View>
        </Card>
      ) : null}

      {(canManage && (phase === 'upcoming' || phase === 'live')) ||
      (canViewAttendance && phase !== 'draft') ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text variant="subheading">Check-in</Text>
            <Text color="textMuted">
              {fence
                ? `I’m Here works within ${formatDistance(fence.radius_m)} of the venue, from ${
                    fence.opens_minutes_before > 0
                      ? `${fence.opens_minutes_before} minutes before the start`
                      : 'the start'
                  } until the end.`
                : 'Set a check-in area so people going can record attendance with I’m Here.'}
            </Text>
            {ev.require_door_code ? (
              <Text variant="caption" color="textMuted">
                Rotating 6-digit door code is required at check-in.
              </Text>
            ) : null}
            {canManage && ev.require_door_code && (phase === 'upcoming' || phase === 'live') ? (
              <Button
                label="Show live door code"
                leftIcon={<Ionicons name="key-outline" size={18} color={colors.onPrimary} />}
                onPress={() => router.push(`/events/${ev.id}/door-code`)}
              />
            ) : null}
            {canManage && (phase === 'upcoming' || phase === 'live') ? (
              <Button
                label={fence ? 'Edit check-in area' : 'Set check-in area'}
                variant={fence || ev.require_door_code ? 'outline' : 'primary'}
                onPress={() => router.push(`/events/${ev.id}/check-in-area`)}
              />
            ) : null}
            {canViewAttendance ? (
              <Button
                label="View attendance"
                variant="outline"
                onPress={() => router.push(`/events/${ev.id}/attendance`)}
              />
            ) : null}
          </View>
        </Card>
      ) : null}

      {canManage && phase !== 'cancelled' && phase !== 'ended' ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text variant="subheading">Manage event</Text>
            <Text color="textMuted">
              {ev.going_count} {ev.registration_required ? 'registered' : 'going'}
              {ev.capacity ? ` of ${ev.capacity}` : ''}
            </Text>
            <Button
              label="Edit event"
              variant="outline"
              onPress={() => router.push(`/events/${ev.id}/edit`)}
            />
            {phase === 'draft' ? (
              <>
                <Button
                  label="Publish event"
                  loading={busy === 'Publish'}
                  onPress={() => void run('Publish', () => publishEvent(ev.id))}
                />
                <Button
                  label="Delete draft"
                  variant="danger"
                  loading={busy === 'Delete'}
                  onPress={() =>
                    Alert.alert('Delete this draft?', 'This can’t be undone.', [
                      { text: 'Keep', style: 'cancel' },
                      {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: () =>
                          void run(
                            'Delete',
                            () => deleteDraft(ev),
                            () => router.back(),
                          ),
                      },
                    ])
                  }
                />
              </>
            ) : cancelling ? (
              <>
                <Input
                  label="Reason (shared with people going)"
                  value={reason}
                  onChangeText={setReason}
                  maxLength={EVENT_LIMITS.cancellationReasonMax}
                />
                <Button
                  label="Cancel event"
                  variant="danger"
                  loading={busy === 'Cancel event'}
                  onPress={() =>
                    void run(
                      'Cancel event',
                      () => cancelEvent(ev.id, reason),
                      () => {
                        setCancelling(false);
                        data.reload();
                      },
                    )
                  }
                />
                <Button label="Keep event" variant="ghost" onPress={() => setCancelling(false)} />
              </>
            ) : (
              <Button label="Cancel event…" variant="ghost" onPress={() => setCancelling(true)} />
            )}
          </View>
        </Card>
      ) : null}
    </Screen>
  );
}
