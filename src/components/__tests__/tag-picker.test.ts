import { describe, expect, it } from '@jest/globals';

import { TAG_PICKER_COLLAPSED, visibleTags } from '../tag-picker';
import type { Interest } from '@/types/database';

const catalog: Interest[] = Array.from({ length: 12 }, (_, i) => ({
  key: `k${i}`,
  label: i === 3 ? 'Basketball' : `Tag ${i}`,
  category: i >= 10 ? 'arts' : 'sports',
  sort_order: i,
})) as Interest[];

describe('visibleTags', () => {
  it('collapses to a few suggestions with a count of the rest', () => {
    const r = visibleTags(catalog, [], null, '', false);
    expect(r.shown).toHaveLength(TAG_PICKER_COLLAPSED);
    expect(r.hidden).toBe(12 - TAG_PICKER_COLLAPSED);
  });

  it('suggests the event category first and leaves chosen tags out', () => {
    const r = visibleTags(catalog, ['k10'], 'arts', '', false);
    expect(r.shown[0]?.key).toBe('k11');
    expect(r.shown.some((t) => t.key === 'k10')).toBe(false);
  });

  it('searches by label and shows everything when expanded', () => {
    expect(visibleTags(catalog, [], null, 'basket', false).shown.map((t) => t.key)).toEqual(['k3']);
    expect(visibleTags(catalog, [], null, '', true)).toEqual({ shown: catalog, hidden: 0 });
  });
});
