import { useMyProfile } from '@/features/profile';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import type { University } from '@/types/database';

/** Used only when a university row has no time zone (never expected). */
export const FALLBACK_TIME_ZONE = 'America/New_York';

async function loadUniversity(id: string): Promise<University | null> {
  if (!supabase) throw new Error('Backend not configured');
  const { data, error } = await supabase
    .from('universities')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** The member's university and its time zone (events are shown in campus time). */
export function useCampus() {
  const profile = useMyProfile();
  const ready = profile.status === 'ready' ? profile.profile : null;
  const universityId = ready?.university_id ?? null;
  const university = useQuery(
    universityId ? `university:${universityId}` : null,
    () => loadUniversity(universityId ?? ''),
    'We couldn’t load your university.',
    { keepPrevious: true },
  );
  return {
    profile: ready,
    university: university.status === 'ready' ? university.data : null,
    timeZone:
      (university.status === 'ready' ? university.data?.timezone : null) ?? FALLBACK_TIME_ZONE,
    loading: !ready || university.status === 'loading' || university.status === 'idle',
    error: university.status === 'error' ? university.message : null,
    reload: university.reload,
  };
}
