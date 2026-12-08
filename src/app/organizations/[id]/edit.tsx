import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { OrganizationForm, type OrganizationFormSubmit } from '@/components/organization-form';
import { EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { useCampus } from '@/features/events';
import {
  getOrganization,
  organizationFormFrom,
  organizationSaveError,
  saveOrganization,
} from '@/features/organizations';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';

export default function EditOrganizationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const org = useQuery(
    id ? `organization-edit:${id}` : null,
    () => getOrganization(id ?? ''),
    'We couldn’t load this organization.',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (campus.loading || org.status === 'idle' || org.status === 'loading') return <LoadingState />;
  if (org.status === 'error') {
    return <ErrorState message={org.message} retry={{ label: 'Try again', onPress: org.reload }} />;
  }
  const profile = campus.profile;
  if (!org.data || !profile?.university_id) {
    return (
      <EmptyState
        icon="people-outline"
        title="Organization not available"
        message="It may have been removed."
      />
    );
  }
  const existing = org.data;
  const owner = { userId: profile.id, universityId: profile.university_id };

  async function submit(s: OrganizationFormSubmit) {
    setSaving(true);
    setError(null);
    try {
      const { logoError } = await saveOrganization({ ...s, existing, owner });
      if (logoError) {
        logger.warn('Organization logo upload failed', logoError);
        Alert.alert('Saved', 'The logo didn’t upload. Try adding it again.');
      }
      router.back();
    } catch (e) {
      logger.warn('Saving organization failed', e);
      setError(organizationSaveError(e));
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <OrganizationForm
        initial={organizationFormFrom(existing)}
        existing={existing}
        saving={saving}
        error={error}
        submitLabel="Save changes"
        onSubmit={(s) => void submit(s)}
      />
    </Screen>
  );
}
