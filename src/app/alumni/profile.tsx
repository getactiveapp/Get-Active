import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { Toggle } from '@/components/toggle';
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  ALUMNI_LIMITS,
  INDUSTRIES,
  alumniProfileToForm,
  emptyAlumniProfile,
  fetchMyAlumniProfile,
  isAlumniAccount,
  saveAlumniProfile,
  validateAlumniProfile,
  type AlumniProfileErrors,
  type AlumniProfileValues,
} from '@/features/alumni';
import { authErrorMessage } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { useMyRoles } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Spec §13/§14 "Create an alumni / Active Alum profile": degree, city, work and network privacy. */
export default function AlumniProfileScreen() {
  const profile = useMyProfile();
  const roles = useMyRoles();
  const me = profile.status === 'ready' ? profile.profile : null;
  const canEditAlumni = Boolean(me && (isAlumniAccount(me.account_type) || roles.isOwner));
  const existing = useQuery(
    canEditAlumni && me ? `alumni-profile:${me.id}` : null,
    () => fetchMyAlumniProfile(me?.id ?? ''),
    'We couldn’t load your alumni profile.',
    // Keep the form mounted (and its "Saved." notice) while the saved row reloads.
    { keepPrevious: true },
  );
  if (profile.status === 'idle' || profile.status === 'loading') return <LoadingState />;
  if (!me || !canEditAlumni) {
    return (
      <Screen edges={['left', 'right']}>
        <EmptyState
          icon="school-outline"
          title="For alumni"
          message="Alumni profiles are for Alumni and Active Alum accounts."
        />
      </Screen>
    );
  }
  if (existing.status === 'error') {
    return (
      <ErrorState
        message={existing.message}
        retry={{ label: 'Try again', onPress: existing.reload }}
      />
    );
  }
  if (existing.status !== 'ready' || !me.university_id) return <LoadingState />;
  return (
    <AlumniProfileForm
      owner={{ userId: me.id, universityId: me.university_id }}
      graduationYear={me.graduation_year}
      initial={existing.data ? alumniProfileToForm(existing.data) : emptyAlumniProfile()}
      onSaved={existing.reload}
    />
  );
}

function AlumniProfileForm({
  owner,
  graduationYear,
  initial,
  onSaved,
}: {
  owner: { userId: string; universityId: string };
  graduationYear: number | null;
  initial: AlumniProfileValues;
  onSaved: () => void;
}) {
  const { spacing } = useTheme();
  const [values, setValues] = useState<AlumniProfileValues>(initial);
  const [errors, setErrors] = useState<AlumniProfileErrors>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof AlumniProfileValues>(key: K, value: AlumniProfileValues[K]) => {
    setSaved(false);
    setValues((v) => ({ ...v, [key]: value }));
  };

  async function save() {
    const result = validateAlumniProfile(values);
    setErrors(result.errors);
    if (!result.fields) return;
    setSaving(true);
    setError(null);
    try {
      await saveAlumniProfile(owner, result.fields);
      setSaved(true);
      onSaved();
    } catch (e) {
      logger.warn('Saving the alumni profile failed', e);
      setError(authErrorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Text color="textMuted">
        Everything here is optional. Your class year comes from your account
        {graduationYear ? ` (Class of ${graduationYear})` : ''}.
      </Text>
      <Input
        label="Degree"
        value={values.degree}
        onChangeText={(t) => set('degree', t)}
        placeholder="e.g. B.S."
        maxLength={ALUMNI_LIMITS.short}
        error={errors.degree}
      />
      <Input
        label="Major"
        value={values.major}
        onChangeText={(t) => set('major', t)}
        placeholder="e.g. Computer Science"
        maxLength={ALUMNI_LIMITS.short}
        error={errors.major}
      />
      <Input
        label="City you live in"
        value={values.currentCity}
        onChangeText={(t) => set('currentCity', t)}
        placeholder="e.g. Columbus, OH"
        maxLength={ALUMNI_LIMITS.short}
        error={errors.currentCity}
        hint="Only the city you type. Get Active never shares your location."
      />
      <View style={{ gap: spacing.xs }}>
        <Text variant="bodyStrong">Industry</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {INDUSTRIES.map((i) => (
            <Chip
              key={i.key}
              role="radio"
              label={i.label}
              selected={values.industry === i.key}
              onPress={() => set('industry', values.industry === i.key ? null : i.key)}
            />
          ))}
        </View>
        {errors.industry ? <Notice tone="error" message={errors.industry} /> : null}
      </View>
      <Input
        label="Position"
        value={values.position}
        onChangeText={(t) => set('position', t)}
        placeholder="e.g. Software Engineer"
        maxLength={ALUMNI_LIMITS.long}
        error={errors.position}
      />
      <Input
        label="Employer"
        value={values.employer}
        onChangeText={(t) => set('employer', t)}
        placeholder="e.g. Acme Corp"
        maxLength={ALUMNI_LIMITS.long}
        error={errors.employer}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <View style={{ flex: 1, gap: spacing.xxs }}>
          <Text variant="bodyStrong">Show me in the Alumni Network</Text>
          <Text variant="caption" color="textMuted">
            Verified alumni of your school and your University Admins can find you by name, class,
            industry or city. They see your name, photo, class year and the details above. Never
            your email or location. There’s no messaging or following.
          </Text>
        </View>
        <Toggle
          label="Show me in the Alumni Network"
          value={values.showInNetwork}
          onValueChange={(v) => set('showInNetwork', v)}
        />
      </View>
      {error ? <Notice tone="error" message={error} /> : null}
      {saved ? <Notice tone="success" message="Saved." /> : null}
      <Button label="Save" loading={saving} onPress={() => void save()} />
      {saved ? (
        <Button label="Back to the Alumni hub" variant="ghost" onPress={() => router.back()} />
      ) : null}
    </Screen>
  );
}
