import { describe, expect, it } from '@jest/globals';

import { initials } from '@/components/avatar';
import { diffInterests, groupInterests } from '@/features/interests';
import { avatarObjectPath } from '@/features/profile';

describe('interests', () => {
  it('diffs saved and chosen interests', () => {
    expect(diffInterests(['a', 'b'], ['b', 'c'])).toEqual({ add: ['c'], remove: ['a'] });
    expect(diffInterests([], [])).toEqual({ add: [], remove: [] });
  });

  it('groups the catalog under readable headings in catalog order', () => {
    const groups = groupInterests([
      { key: 'football', label: 'Football', category: 'sports', sort_order: 1 },
      { key: 'poetry', label: 'Poetry', category: 'arts', sort_order: 2 },
      { key: 'track', label: 'Track', category: 'sports', sort_order: 3 },
    ]);
    expect(groups.map((g) => g.title)).toEqual(['Sports & Fitness', 'Arts & Performance']);
    expect(groups[0]?.items.map((i) => i.key)).toEqual(['football', 'track']);
  });
});

describe('profile photos', () => {
  it('stores photos under <university>/<member>/ to match storage policies', () => {
    expect(avatarObjectPath({ id: 'u1', university_id: 'csu' }, 42)).toBe('csu/u1/42.jpg');
    expect(() => avatarObjectPath({ id: 'u1', university_id: null }, 42)).toThrow();
  });

  it('builds initials for the fallback avatar', () => {
    expect(initials('Jo Ann Doe')).toBe('JD');
    expect(initials('jo')).toBe('J');
    expect(initials('')).toBe('?');
  });
});
