import { useLocalSearchParams } from 'expo-router';

import { EmptyState, ErrorState, LoadingState, Screen } from '@/components/ui';
import { YardListingForm } from '@/components/yard/listing-form';
import { useCampus } from '@/features/events';
import { getOwnListingRow, listCategories, listMeetupSpots } from '@/features/yard';
import { useQuery } from '@/lib/use-query';

async function load(id: string) {
  const [listing, categories, spots] = await Promise.all([
    getOwnListingRow(id),
    listCategories(),
    listMeetupSpots(),
  ]);
  return { listing, categories, spots };
}

const EDITABLE = ['draft', 'screening', 'pending_review', 'rejected', 'active'];

/** Edit your own listing (drafts, rejected listings, or live ones without bids or offers). */
export default function EditYardListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const data = useQuery(
    id ? `yard-edit:${id}` : null,
    () => load(id ?? ''),
    'We couldn’t load this listing.',
  );
  if (campus.loading || data.status === 'idle' || data.status === 'loading')
    return <LoadingState />;
  if (data.status === 'error') {
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  }
  const { listing } = data.data;
  const profile = campus.profile;
  if (!listing || !profile?.university_id || listing.seller_id !== profile.id) {
    return (
      <EmptyState
        icon="document-outline"
        title="Listing not available"
        message="Only the seller can edit a listing."
      />
    );
  }
  if (!EDITABLE.includes(listing.status)) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title="This listing can’t be edited"
        message="Reserved, completed, ended and removed listings stay as they are."
      />
    );
  }
  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <YardListingForm
        listing={listing}
        categories={data.data.categories}
        spots={data.data.spots}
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
