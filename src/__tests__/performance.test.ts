import { describe, expect, it } from '@jest/globals';

import { cachedImageSource } from '@/lib/signed-url';

describe('image caching (Phase 14)', () => {
  it('keys signed Storage URLs by bucket path so a re-signed URL hits the disk cache', () => {
    const a = cachedImageSource(
      'https://x.supabase.co/storage/v1/object/sign/avatars/csu/u1/1700.jpg?token=aaa',
    );
    const b = cachedImageSource(
      'https://x.supabase.co/storage/v1/object/sign/avatars/csu/u1/1700.jpg?token=bbb',
    );
    expect(a.uri).toContain('token=aaa');
    expect(a.cacheKey).toBe('supabase-storage/avatars/csu/u1/1700.jpg');
    expect(b.cacheKey).toBe(a.cacheKey);
  });

  it('gives different photos different keys', () => {
    const a = cachedImageSource(
      'https://x.supabase.co/storage/v1/object/sign/avatars/csu/u1/1.jpg?t=1',
    );
    const b = cachedImageSource(
      'https://x.supabase.co/storage/v1/object/sign/avatars/csu/u1/2.jpg?t=1',
    );
    expect(a.cacheKey).not.toBe(b.cacheKey);
  });

  it('leaves other URLs alone', () => {
    expect(cachedImageSource('https://tile.example.com/1/2/3.png')).toEqual({
      uri: 'https://tile.example.com/1/2/3.png',
      cacheKey: 'https://tile.example.com/1/2/3.png',
    });
  });
});
