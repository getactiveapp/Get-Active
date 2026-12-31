import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

import { Chip } from '@/components/chip';

import { EventForm, type EventFormSubmit } from '@/components/event-form';
import { EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { emptyEventForm, expectedHostKind, saveEvent, useCampus } from '@/features/events';
import { loadInterestCatalog } from '@/features/interests';
import { myOrganizations } from '@/features/organizations';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

export default function NewEventScreen() {
  const campus = useCampus();
  const permissions = usePermissions();
  const { spacing, colors, radius } = useTheme();
  const params = useLocalSearchParams<{ organizationId?: string }>();
  const interests = useQuery('interest-catalog', loadInterestCatalog, 'We couldn’t load tags.');
  const orgs = useQuery(
    'my-organizations',
    myOrganizations,
    'We couldn’t load your organizations.',
  );
  // undefined = not chosen yet (defaults below), null = host as yourself.
  const [hostOrg, setHostOrg] = useState<string | null | undefined>(params.organizationId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (
    campus.loading ||
    interests.status === 'loading' ||
    interests.status === 'idle' ||
    orgs.status === 'loading' ||
    orgs.status === 'idle' ||
    // Wait for permissions too, so creators never see the locked screen while they load (Phase 14).
    permissions.status === 'loading' ||
    permissions.status === 'idle'
  ) {
    return <LoadingState />;
  }
  if (permissions.status === 'error') {
    return (
      <ErrorState
        message={permissions.message}
        retry={{ label: 'Try again', onPress: permissions.reload }}
      />
    );
  }
  if (interests.status === 'error') {
    return (
      <ErrorState
        message={interests.message}
        retry={{ label: 'Try again', onPress: interests.reload }}
      />
    );
  }
  const profile = campus.profile;
  if (!profile?.university_id || !permissions.permissions.has('events.create')) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Event creation isn’t available"
        message="Faculty, Staff, Active Members, Active Alum and University Admins can create events."
      />
    );
  }
  // Organizations that can host (active). If loading them failed, hosting as yourself still works.
  const hostOrgs = orgs.status === 'ready' ? orgs.data.filter((o) => o.status === 'active') : [];
  // Active Members' events default to their organization, so the organizer label is the org.
  const defaultOrg =
    profile.account_type === 'active_member' && hostOrgs.length ? (hostOrgs[0]?.id ?? null) : null;
  const chosen = hostOrg === undefined ? defaultOrg : hostOrg;
  const selectedOrg = hostOrgs.find((o) => o.id === chosen) ?? null;
  const owner = {
    userId: profile.id,
    universityId: profile.university_id,
    organizationId: selectedOrg?.id ?? null,
  };

  async function submit(s: EventFormSubmit) {
    setSaving(true);
    setError(null);
    try {
      const { event, imageError } = await saveEvent({ ...s, owner });
      if (imageError) {
        logger.warn('Event image upload failed', imageError);
        Alert.alert(
          'Event saved',
          'The cover image didn’t upload. You can add it again from Edit.',
        );
      }
      router.replace(`/events/${event.id}`);
    } catch (e) {
      logger.warn('Creating event failed', e);
      const code = (e as { code?: string } | null)?.code;
      setError(
        code === '23505'
          ? 'You already have an event with this title at that start time.'
          : authErrorMessage(e),
      );
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: spacing.sm,
          padding: spacing.sm + 2,
          borderRadius: radius.md,
          backgroundColor: colors.surfaceAlt,
        }}
      >
        <Ionicons name="calendar-outline" size={18} color={colors.brand} style={{ marginTop: 1 }} />
        <Text variant="caption" color="textSecondary" style={{ flex: 1 }}>
          Schedule a campus event with a date, time and location. It shows on Events and the map,
          and students can RSVP.
        </Text>
      </View>
      {hostOrgs.length ? (
        <View style={{ gap: spacing.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text variant="label">Hosted by</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flex: 1, marginRight: -spacing.lg }}
              contentContainerStyle={{
                flexDirection: 'row',
                gap: spacing.sm,
                paddingVertical: spacing.xs,
                paddingRight: spacing.lg,
              }}
            >
              <Chip
                role="radio"
                label={profile.display_name || 'Yourself'}
                selected={selectedOrg === null}
                onPress={() => setHostOrg(null)}
              />
              {hostOrgs.map((o) => (
                <Chip
                  key={o.id}
                  role="radio"
                  label={o.name}
                  selected={selectedOrg?.id === o.id}
                  onPress={() => setHostOrg(o.id)}
                />
              ))}
            </ScrollView>
          </View>
          <Text variant="caption" color="textMuted">
            {selectedOrg
              ? `Shows ${selectedOrg.name} as the organizer, lists the event on its page. This can’t be changed later.`
              : 'Shows you as the organizer.'}
          </Text>
        </View>
      ) : orgs.status === 'error' ? (
        <Text variant="caption" color="textMuted">
          {orgs.message} You can still host as yourself.
        </Text>
      ) : null}
      <EventForm
        initial={emptyEventForm()}
        interests={interests.data}
        timeZone={campus.timeZone}
        hostKind={expectedHostKind(
          profile.account_type,
          permissions.permissions.has('events.manage_any'),
        )}
        saving={saving}
        error={error}
        onSubmit={(s) => void submit(s)}
      />
    </Screen>
  );
}
