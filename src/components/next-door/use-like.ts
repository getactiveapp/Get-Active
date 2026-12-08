import { useState } from 'react';

import { authErrorMessage } from '@/features/auth';
import { likeNextDoorEvent, type NextDoorEvent, unlikeNextDoorEvent } from '@/features/next-door';
import { logger } from '@/lib/logger';

type Override = { liked: boolean; like_count: number };

/** Optimistic like/unlike; the server (RLS + rate limit) has the final word. */
export function useNextDoorLikes(userId: string | null) {
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [error, setError] = useState<string | null>(null);
  const key = (ev: Pick<NextDoorEvent, 'kind' | 'id'>) => `${ev.kind}:${ev.id}`;

  function apply<T extends NextDoorEvent>(ev: T): T {
    const o = overrides[key(ev)];
    return o ? { ...ev, ...o } : ev;
  }

  async function toggle(raw: NextDoorEvent) {
    if (!userId) return;
    const ev = apply(raw);
    const next: Override = {
      liked: !ev.liked,
      like_count: Math.max(0, ev.like_count + (ev.liked ? -1 : 1)),
    };
    setError(null);
    setOverrides((o) => ({ ...o, [key(ev)]: next }));
    try {
      if (ev.liked) await unlikeNextDoorEvent(ev, userId);
      else await likeNextDoorEvent(ev, userId);
    } catch (e) {
      logger.warn('Next Door like failed', e);
      setOverrides((o) => ({ ...o, [key(ev)]: { liked: ev.liked, like_count: ev.like_count } }));
      setError(authErrorMessage(e));
    }
  }

  return { apply, toggle, error };
}
