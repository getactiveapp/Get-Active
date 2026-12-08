export const POST_MAX_LENGTH = 2000;

/** Mirrors posts.body check (1-2000 characters after trimming). */
export function validatePostBody(body: string): string | null {
  const trimmed = body.trim();
  if (!trimmed) return 'Write something to post.';
  if (trimmed.length > POST_MAX_LENGTH) return `Keep it under ${POST_MAX_LENGTH} characters.`;
  return null;
}

/** "Just now", "5m", "3h", "2d", then a short date in the campus time zone. */
export function postAge(createdAt: string, timeZone: string, now: number = Date.now()): string {
  const ms = now - new Date(createdAt).getTime();
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone }).format(
    new Date(createdAt),
  );
}

/** Who may delete a post in the UI (the database decides for real). */
export function canDeletePost(
  post: { author_id: string; organization_id: string | null },
  viewer: { userId: string; managedOrgIds: readonly string[]; canModerate: boolean },
): boolean {
  return (
    post.author_id === viewer.userId ||
    viewer.canModerate ||
    (post.organization_id !== null && viewer.managedOrgIds.includes(post.organization_id))
  );
}
