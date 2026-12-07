import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { EventForm, type EventFormSubmit } from '@/components/event-form';
import { EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { emptyEventForm, expectedHostKind, saveEvent, useCampus } from '@/features/events';
import { loadInterestCatalog } from '@/features/interests';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';

export default function NewEventScreen() {
  const campus = useCampus();
  const permissions = usePermissions();
  const interests = useQuery('interest-catalog', loadInterestCatalog, 'We couldn’t load tags.');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (campus.loading || interests.status === 'loading' || interests.status === 'idle') {
    return <LoadingState />;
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
  const owner = { userId: profile.id, universityId: profile.university_id };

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
      setError(authErrorMessage(e));
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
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
