import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { OrganizationForm, type OrganizationFormSubmit } from '@/components/organization-form';
import { EmptyState, LoadingState, Screen } from '@/components/ui';
import { useCampus } from '@/features/events';
import {
  emptyOrganizationForm,
  organizationSaveError,
  saveOrganization,
} from '@/features/organizations';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';

export default function NewOrganizationScreen() {
  const campus = useCampus();
  const permissions = usePermissions();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (campus.loading || permissions.status === 'loading' || permissions.status === 'idle') {
    return <LoadingState />;
  }
  const profile = campus.profile;
  if (!profile?.university_id || !permissions.permissions.has('organizations.manage_own')) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Organization profiles aren’t available"
        message="Approved Active Members and University Admins can create organization profiles."
      />
    );
  }
  const owner = { userId: profile.id, universityId: profile.university_id };

  async function submit(s: OrganizationFormSubmit) {
    setSaving(true);
    setError(null);
    try {
      const { org, logoError, contactError } = await saveOrganization({ ...s, owner });
      if (contactError) {
        logger.warn('Saving contact details failed', contactError);
        Alert.alert(
          'Organization created',
          'The contact details didn’t save. You can add them from Edit.',
        );
      }
      if (logoError) {
        logger.warn('Organization logo upload failed', logoError);
        Alert.alert('Organization created', 'The logo didn’t upload. You can add it from Edit.');
      }
      router.replace(`/organizations/${org.id}`);
    } catch (e) {
      logger.warn('Creating organization failed', e);
      setError(organizationSaveError(e));
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <OrganizationForm
        initial={emptyOrganizationForm()}
        saving={saving}
        error={error}
        submitLabel="Create organization"
        onSubmit={(s) => void submit(s)}
      />
    </Screen>
  );
}
