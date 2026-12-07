import { supabase } from '@/lib/supabase';
import type { SearchResult } from '@/types/database';

export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_PAGE_SIZE = 20;

/** public.search_campus(): verified members, own university, RLS-equivalent checks in SQL. */
export async function searchCampus(query: string, offset: number): Promise<SearchResult[]> {
  if (!supabase) throw new Error('Backend not configured');
  const { data, error } = await supabase.rpc('search_campus', {
    p_query: query,
    p_limit: SEARCH_PAGE_SIZE,
    p_offset: offset,
  });
  if (error) throw error;
  return data;
}
