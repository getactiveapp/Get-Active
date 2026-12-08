import { useMemo } from 'react';

import { useCampus } from '@/features/events/use-campus';
import { usePermissions } from '@/features/rbac';

/** The signed-in member as a post viewer (likes, sharing, reports). UI only; the database decides. */
export function usePostViewer() {
  const campus = useCampus();
  const { permissions } = usePermissions();
  const userId = campus.profile?.id ?? null;
  const universityId = campus.profile?.university_id ?? null;
  const canInteract = permissions.has('posts.interact');
  const canReport = permissions.has('reports.create');
  const viewer = useMemo(
    () =>
      userId && universityId && permissions.has('posts.view')
        ? { userId, universityId, canInteract, canReport }
        : undefined,
    [userId, universityId, canInteract, canReport, permissions],
  );
  return { viewer, campus, permissions };
}
