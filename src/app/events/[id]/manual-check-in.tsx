import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import {
  Button,
  ChoiceList,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  MANUAL_REASONS,
  MANUAL_REASON_LABELS,
  manualCheckIn,
  manualOutcomeMessage,
  validateManualForm,
  type ManualFormErrors,
  type ManualOutcome,
  type ManualReason,
} from '@/features/attendance';
import { loadSignUpOptions, useSession } from '@/features/auth';
import { getEvent, useCampus } from '@/features/events';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

function isReason(value: string | undefined): value is ManualReason {
  return (MANUAL_REASONS as readonly string[]).includes(value ?? '');
}

/** Which field a refused request points at. */
const FIELD_FOR: Partial<Record<ManualOutcome, keyof ManualFormErrors>> = {
  invalid_name: 'fullName',
  invalid_year: 'classYear',
  invalid_email: 'studentEmail',
  email_mismatch: 'studentEmail',
  invalid_reason: 'reason',
};

/**
 * Manual check-in (Phase 5 decision): for phones with no GPS or no usable location.
 * It sends name, class year and school email. Nothing is verified by this: the
 * request stays pending until a University Admin approves it.
 */
export default function ManualCheckInScreen() {
  const { colors, spacing } = useTheme();
  const { id, reason: reasonParam } = useLocalSearchParams<{ id: string; reason?: string }>();
  const campus = useCampus();
  const { session } = useSession();
  const event = useQuery(
    id ? `event:${id}` : null,
    () => getEvent(id ?? ''),
    'We couldn’t load the event.',
    { keepPrevious: true },
  );
  const options = useQuery(
    'sign-up-options',
    loadSignUpOptions,
    'We couldn’t load your school’s email rule.',
    {
      keepPrevious: true,
    },
  );
  const [fullName, setFullName] = useState('');
  const [classYear, setClassYear] = useState('');
  const [studentEmail, setStudentEmail] = useState(session?.user.email ?? '');
  const [reason, setReason] = useState<ManualReason | null>(
    isReason(reasonParam) ? reasonParam : null,
  );
  const [errors, setErrors] = useState<ManualFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<ManualOutcome | null>(null);

  if (
    campus.loading ||
    event.status === 'loading' ||
    event.status === 'idle' ||
    options.status === 'loading' ||
    options.status === 'idle'
  )
    return <LoadingState />;
  if (event.status === 'error' || options.status === 'error') {
    return (
      <ErrorState
        message={event.status === 'error' ? event.message : 'We couldn’t load the form.'}
        retry={{
          label: 'Try again',
          onPress: () => {
            event.reload();
            options.reload();
          },
        }}
      />
    );
  }
  const ev = event.data;
  const profile = campus.profile;
  if (!ev || !profile) {
    return (
      <EmptyState
        icon="calendar-outline"
        title="Event not available"
        message="It may have been removed."
      />
    );
  }

  if (sent === 'requested' || sent === 'already_requested') {
    const msg = manualOutcomeMessage(sent);
    return (
      <Screen>
        <View style={{ alignItems: 'center', gap: spacing.md, paddingTop: spacing.xl }}>
          <Ionicons name="time" size={72} color={colors.warning} />
          <Text variant="title" style={{ textAlign: 'center' }} accessibilityRole="header">
            {msg.title}
          </Text>
          <Text color="textMuted" style={{ textAlign: 'center' }}>
            {msg.message}
          </Text>
        </View>
        <Button label="Back to event" onPress={() => router.back()} />
      </Screen>
    );
  }

  const rules = options.data.rules.filter((r) => r.university_id === profile.university_id);

  async function submit() {
    setFormError(null);
    const { errors: found, fields } = validateManualForm(
      { fullName, classYear, studentEmail, reason },
      {
        accountType: profile?.account_type ?? 'student',
        accountEmail: session?.user.email ?? null,
        rules,
      },
    );
    setErrors(found);
    if (!fields) return;
    setBusy(true);
    try {
      const result = await manualCheckIn({ eventId: ev?.id ?? '', ...fields });
      if (result.outcome === 'requested' || result.outcome === 'already_requested') {
        setSent(result.outcome);
        return;
      }
      const msg = manualOutcomeMessage(result.outcome);
      const field = FIELD_FOR[result.outcome];
      if (field) setErrors({ [field]: msg.message });
      else setFormError(`${msg.title}. ${msg.message}`);
    } catch (e) {
      logger.warn('Manual check-in failed', e);
      setFormError('We couldn’t reach Get Active. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen keyboardAware>
      <Text variant="subheading">{ev.title}</Text>
      <Notice
        tone="info"
        title="Check in without location"
        message="Use this only if your phone can’t share a location. A University Admin reviews it, so it shows as pending (not verified) until they approve it."
      />
      {formError ? <Notice tone="error" message={formError} /> : null}
      <Input
        label="Full name"
        value={fullName}
        onChangeText={setFullName}
        error={errors.fullName}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        maxLength={100}
      />
      <Input
        label="Class year"
        hint="The year you graduate or graduated, like 2028"
        value={classYear}
        onChangeText={setClassYear}
        error={errors.classYear}
        keyboardType="number-pad"
        maxLength={4}
      />
      <Input
        label="Student email"
        value={studentEmail}
        onChangeText={setStudentEmail}
        error={errors.studentEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
        autoCorrect={false}
        maxLength={254}
      />
      <ChoiceList
        label="Why can’t you use location?"
        choices={MANUAL_REASONS.map((value) => ({ value, label: MANUAL_REASON_LABELS[value] }))}
        value={reason}
        onChange={setReason}
        error={errors.reason}
      />
      <Button label="Send for review" loading={busy} onPress={() => void submit()} />
      <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
