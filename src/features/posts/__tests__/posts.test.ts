import { describe, expect, it } from '@jest/globals';

import { POST_MAX_LENGTH, canDeletePost, postAge, validatePostBody } from '@/features/posts';

describe('posts', () => {
  it('validates the body like the database', () => {
    expect(validatePostBody('   ')).not.toBeNull();
    expect(validatePostBody('Hello campus')).toBeNull();
    expect(validatePostBody('x'.repeat(POST_MAX_LENGTH + 1))).not.toBeNull();
  });

  it('shows a short age', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    expect(postAge('2026-12-08T11:59:30Z', 'America/New_York', now)).toBe('Just now');
    expect(postAge('2026-12-08T11:55:00Z', 'America/New_York', now)).toBe('5m');
    expect(postAge('2026-12-08T09:00:00Z', 'America/New_York', now)).toBe('3h');
    expect(postAge('2026-12-06T12:00:00Z', 'America/New_York', now)).toBe('2d');
    expect(postAge('2026-11-20T12:00:00Z', 'America/New_York', now)).toBe('Nov 20');
  });

  it('offers delete to the author, org managers and moderators only', () => {
    const post = { author_id: 'a', organization_id: 'o' };
    const viewer = { userId: 'x', managedOrgIds: [] as string[], canModerate: false };
    expect(canDeletePost(post, viewer)).toBe(false);
    expect(canDeletePost(post, { ...viewer, userId: 'a' })).toBe(true);
    expect(canDeletePost(post, { ...viewer, managedOrgIds: ['o'] })).toBe(true);
    expect(canDeletePost(post, { ...viewer, canModerate: true })).toBe(true);
    expect(
      canDeletePost({ author_id: 'a', organization_id: null }, { ...viewer, managedOrgIds: ['o'] }),
    ).toBe(false);
  });
});
