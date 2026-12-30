import { EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { YardListingForm } from '@/components/yard/listing-form';
import { useCampus } from '@/features/events';
import { usePermissions } from '@/features/rbac';
import { listCategories, listMeetupSpots } from '@/features/yard';
import { useQuery } from '@/lib/use-query';

async function loadChoices() {
  const [categories, spots] = await Promise.all([listCategories(), listMeetupSpots()]);
  return { categories, spots };
}

/** Spec §37: create a listing. */
export default function NewYardListingScreen() {
  const campus = useCampus();
  const { permissions, status } = usePermissions();
  const canList = permissions.has('yard.list');
  const choices = useQuery(
    canList ? 'yard-form-choices' : null,
    loadChoices,
    'We couldn’t load The Yard categories.',
  );
  if (campus.loading || status === 'loading' || status === 'idle') return <LoadingState />;
  const profile = campus.profile;
  if (!profile?.university_id || !canList) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="Listing isn’t available"
        message="Verified members of your university can list in The Yard."
      />
    );
  }
  if (choices.status === 'idle' || choices.status === 'loading') return <LoadingState />;
  if (choices.status === 'error') {
    return (
      <ErrorState
        message={choices.message}
        retry={{ label: 'Try again', onPress: choices.reload }}
      />
    );
  }
  return (
    <Screen maxWidth="narrow" edges={['left', 'right']} keyboardAware>
      <YardListingForm
        listing={null}
        categories={choices.data.categories}
        spots={choices.data.spots}
        owner={{ userId: profile.id, universityId: profile.university_id }}
        campus={
          campus.university?.latitude != null && campus.university?.longitude != null
            ? {
                latitude: Number(campus.university.latitude),
                longitude: Number(campus.university.longitude),
                boundaryM: campus.university.yard_boundary_m,
              }
            : null
        }
      />
    </Screen>
  );
}
