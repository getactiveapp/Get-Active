import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { EventForm, type EventFormSubmit } from '@/components/event-form';
import { EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { eventPhase, eventToForm, getEvent, saveEvent, useCampus } from '@/features/events';
import { loadInterestCatalog } from '@/features/interests';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';

async function load(id: string) {
  const [event, interests] = await Promise.all([getEvent(id), loadInterestCatalog()]);
  return { event, interests };
}

export default function EditEventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const data = useQuery(
    id ? `event-edit:${id}` : null,
    () => load(id ?? ''),
    'We couldn’t load this event.',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (campus.loading || data.status === 'loading' || data.status === 'idle')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { event, interests } = data.data;
  const profile = campus.profile;
  if (!event || !profile?.university_id) {
    return <EmptyState icon="calendar-outline" title="Event not available" />;
  }
  const phase = eventPhase(event);
  if (phase === 'cancelled' || phase === 'ended') {
    return (
      <EmptyState
        icon="calendar-outline"
        title={phase === 'cancelled' ? 'This event was cancelled' : 'This event has ended'}
        message="Cancelled and past events can’t be edited."
      />
    );
  }
  const existing = event;
  const owner = { userId: profile.id, universityId: profile.university_id };

  async function submit(s: EventFormSubmit) {
    setSaving(true);
    setError(null);
    try {
      const { imageError } = await saveEvent({ ...s, owner, existing });
      if (imageError) {
        logger.warn('Event image change failed', imageError);
        Alert.alert('Event saved', 'The cover image change didn’t go through. Try again.');
      }
      router.back();
    } catch (e) {
      logger.warn('Saving event failed', e);
      const code = (e as { code?: string } | null)?.code;
      setError(
        code === '42501'
          ? 'You no longer have permission to manage this event.'
          : authErrorMessage(e),
      );
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <EventForm
        initial={eventToForm(existing)}
        existing={existing}
        interests={interests}
        timeZone={campus.timeZone}
        hostKind={event.host_kind}
        saving={saving}
        error={error}
        onSubmit={(s) => void submit(s)}
      />
    </Screen>
  );
}
