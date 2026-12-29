import type * as Notifications from 'expo-notifications';

const MAX_REMEMBERED = 100;
const received = new Set<string>();
const listeners = new Set<(id: string) => void>();

/** The in-app notification that a foreground system notification refers to, if any. */
export function foregroundPushId(notification: Notifications.Notification): string | null {
  const data = notification.request.content.data;
  const id = data?.notification_id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

export function hasForegroundPush(id: string): boolean {
  return received.has(id);
}

/** Records a system banner shown while the app is open and removes its in-app duplicate. */
export function recordForegroundPush(notification: Notifications.Notification): void {
  const id = foregroundPushId(notification);
  if (!id) return;
  received.add(id);
  if (received.size > MAX_REMEMBERED) {
    const oldest = received.values().next().value;
    if (typeof oldest === 'string') received.delete(oldest);
  }
  for (const listener of listeners) listener(id);
}

export function onForegroundPush(listener: (id: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
