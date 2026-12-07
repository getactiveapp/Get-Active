import { recommendedEvents, searchEvents } from '@/features/events/api';
import { isPopular } from '@/features/events/status';
import { loadInterestCatalog, loadMemberInterests } from '@/features/interests';
import { listNotifications } from '@/features/notifications';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import type { Event, Interest, Notification, University } from '@/types/database';

export interface HomeData {
  university: University | null;
  interests: Interest[];
  recentNotifications: Notification[];
  /** Spec §18: upcoming, recommended and popular events. */
  upcomingEvents: Event[];
  recommendedEvents: Event[];
  popularEvents: Event[];
}

const HOME_EVENTS = 5;

async function loadHome(userId: string, universityId: string | null): Promise<HomeData> {
  if (!supabase) throw new Error('Backend not configured');
  const [university, catalog, mine, notifications, upcoming, recommended, popular] =
    await Promise.all([
      universityId
        ? supabase.from('universities').select('*').eq('id', universityId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      loadInterestCatalog(),
      loadMemberInterests(userId),
      listNotifications(undefined, 3),
      searchEvents({ limit: HOME_EVENTS }),
      recommendedEvents(HOME_EVENTS),
      searchEvents({ sort: 'popular', limit: HOME_EVENTS }),
    ]);
  if (university.error) throw university.error;
  return {
    university: university.data,
    interests: catalog.filter((i) => mine.includes(i.key)),
    recentNotifications: notifications,
    upcomingEvents: upcoming,
    recommendedEvents: recommended,
    // Spec §19 popularity: only events at the Popular threshold (100+ going).
    popularEvents: popular.filter(isPopular),
  };
}

/** Everything Home shows, in one parallel load. `version` forces a reload. */
export function useHomeData(userId: string | null, universityId: string | null, version: string) {
  return useQuery(
    userId ? `home:${userId}:${version}` : null,
    () => loadHome(userId ?? '', universityId),
    'We couldn’t load your Home. Check your connection and try again.',
    { keepPrevious: true },
  );
}
