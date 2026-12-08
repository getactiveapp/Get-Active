import {
  FEATURED_LIMIT,
  homeCarousel,
  listFeaturedEvents,
  listUpcomingOrganizationEvents,
  recommendedEvents,
  searchEvents,
  type FeaturedSource,
} from '@/features/events';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import type { Event, University } from '@/types/database';

export interface HomeData {
  university: University | null;
  /** Top carousel: admin-featured events, or popular + recommended picks. */
  carousel: { source: FeaturedSource; events: Event[]; featuredIds: string[] };
  /** Spec §18: upcoming, recommended and popular events. */
  upcomingEvents: Event[];
  /** Shown separately only when admins featured events (otherwise they lead the carousel). */
  recommendedEvents: Event[];
}

export const HOME_UPCOMING = 10;
const HOME_PICKS = 6;

async function loadHome(universityId: string | null): Promise<HomeData> {
  if (!supabase) throw new Error('Backend not configured');
  const [university, featured, upcoming, recommended, popular, organizationEvents] =
    await Promise.all([
      universityId
        ? supabase.from('universities').select('*').eq('id', universityId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      listFeaturedEvents(),
      searchEvents({ limit: HOME_UPCOMING }),
      recommendedEvents(HOME_PICKS),
      searchEvents({ sort: 'popular', limit: HOME_PICKS }),
      listUpcomingOrganizationEvents(),
    ]);
  if (university.error) throw university.error;
  return {
    university: university.data,
    carousel: homeCarousel(
      featured,
      popular,
      recommended,
      upcoming,
      FEATURED_LIMIT,
      organizationEvents,
    ),
    upcomingEvents: upcoming,
    recommendedEvents: recommended,
  };
}

/** Everything Home shows, in one parallel load. `version` forces a reload. */
export function useHomeData(userId: string | null, universityId: string | null, version: string) {
  return useQuery(
    userId ? `home:${userId}:${version}` : null,
    () => loadHome(universityId),
    'We couldn’t load your Home. Check your connection and try again.',
    { keepPrevious: true },
  );
}
