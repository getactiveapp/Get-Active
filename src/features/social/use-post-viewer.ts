import { useMemo } from 'react';

import { useCampus } from '@/features/events/use-campus';
import { usePermissions } from '@/features/rbac';

/** The signed-in member as a post viewer (likes, sharing, reports). UI only; the database decides. */
export function usePostViewer() {
  const campus = useCampus();
  const permissionState = usePermissions();
  const { permissions } = permissionState;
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
  // Until permissions arrive, viewer is undefined; screens show loading instead of a locked state.
  const permissionsLoading =
    permissionState.status === 'idle' || permissionState.status === 'loading';
  const permissionsError = permissionState.status === 'error' ? permissionState.message : null;
  return {
    viewer,
    campus,
    permissions,
    permissionsLoading,
    permissionsError,
    reloadPermissions: permissionState.reload,
  };
}
