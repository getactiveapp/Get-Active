import { router } from 'expo-router';
import { Pressable } from 'react-native';

import { ContactReview } from '@/components/contact-review';
import { Card, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { listPendingOrganizationContacts } from '@/features/organizations';
import { usePermissions } from '@/features/rbac';
import { useQuery } from '@/lib/use-query';

/** University Admins review organization contact details before they're public. */
export default function ReviewOrganizationContactsScreen() {
  const permissions = usePermissions();
  const allowed = permissions.status === 'ready' && permissions.permissions.has('roles.manage');
  const pending = useQuery(
    allowed ? 'pending-organization-contacts' : null,
    listPendingOrganizationContacts,
    'We couldn’t load contact details to review.',
  );

  if (permissions.status === 'idle' || permissions.status === 'loading') return <LoadingState />;
  if (!allowed) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Not available"
        message="Only University Admins review organization contact details."
      />
    );
  }
  if (pending.status === 'idle' || pending.status === 'loading') return <LoadingState />;
  if (pending.status === 'error') {
    return (
      <ErrorState
        message={pending.message}
        retry={{ label: 'Try again', onPress: pending.reload }}
      />
    );
  }
  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={pending.reload} keyboardAware>
      {pending.data.length === 0 ? (
        <EmptyState
          icon="checkmark-circle-outline"
          title="All caught up"
          message="No organization contact details are waiting for review."
        />
      ) : (
        pending.data.map((c) => (
          <Card key={c.organization_id}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${c.organization_name}`}
              onPress={() => router.push(`/organizations/${c.organization_id}`)}
            >
              <Text variant="subheading">{c.organization_name}</Text>
            </Pressable>
            <ContactReview
              organizationId={c.organization_id}
              contact={c}
              onReviewed={pending.reload}
            />
          </Card>
        ))
      )}
    </Screen>
  );
}
