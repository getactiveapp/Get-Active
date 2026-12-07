import { supabase } from '@/lib/supabase';
import type { Interest } from '@/types/database';

export const MAX_INTERESTS = 10;

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export async function loadInterestCatalog(): Promise<Interest[]> {
  const { data, error } = await client().from('interests').select('*').order('sort_order');
  if (error) throw error;
  return data;
}

export async function loadMemberInterests(userId: string): Promise<string[]> {
  const { data, error } = await client()
    .from('profile_interests')
    .select('interest_key')
    .eq('user_id', userId);
  if (error) throw error;
  return data.map((row) => row.interest_key);
}

export function diffInterests(
  before: readonly string[],
  after: readonly string[],
): { add: string[]; remove: string[] } {
  return {
    add: after.filter((k) => !before.includes(k)),
    remove: before.filter((k) => !after.includes(k)),
  };
}

/** Removes first so a swap never trips the 10-interest limit. */
export async function saveMemberInterests(
  userId: string,
  before: readonly string[],
  after: readonly string[],
): Promise<void> {
  const { add, remove } = diffInterests(before, after);
  const c = client();
  if (remove.length > 0) {
    const { error } = await c
      .from('profile_interests')
      .delete()
      .eq('user_id', userId)
      .in('interest_key', remove);
    if (error) throw error;
  }
  if (add.length > 0) {
    const { error } = await c
      .from('profile_interests')
      .insert(add.map((interest_key) => ({ user_id: userId, interest_key })));
    if (error) throw error;
  }
}

export const INTEREST_CATEGORY_LABELS: Record<Interest['category'], string> = {
  sports: 'Sports & Fitness',
  arts: 'Arts & Performance',
  culture: 'Campus Culture',
  community: 'Community',
  career: 'Career',
  lifestyle: 'Lifestyle',
  academics: 'Academics',
};

export function groupInterests(
  catalog: readonly Interest[],
): { title: string; items: Interest[] }[] {
  const groups = new Map<string, Interest[]>();
  for (const interest of catalog) {
    const title = INTEREST_CATEGORY_LABELS[interest.category] ?? interest.category;
    groups.set(title, [...(groups.get(title) ?? []), interest]);
  }
  return [...groups.entries()].map(([title, items]) => ({ title, items }));
}
