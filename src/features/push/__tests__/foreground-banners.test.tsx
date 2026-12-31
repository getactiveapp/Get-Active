import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { useEffect } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import Constants from 'expo-constants';
import type { Notification as PushNotification, NotificationHandler } from 'expo-notifications';
import { Platform, Text } from 'react-native';

import type { MockDb } from '@/test-utils/supabase-mock';
import type { Notification } from '@/types/database';

import {
  NotificationsProvider,
  useNotifications,
} from '@/features/notifications/notifications-provider';
import '../push-sync';

type Permission = {
  granted: boolean;
  canAskAgain: boolean;
  ios?: { allowsAlert: boolean; alertStyle: number };
};

const mockState: {
  db: MockDb | null;
  userId: string | null;
  channelCalls: number;
  refresh: (() => void) | null;
  token: string | null;
  permission: Permission;
  permissionError: Error | null;
  permissionGate: Promise<void> | null;
} = {
  db: null,
  userId: 'u1',
  channelCalls: 0,
  refresh: null,
  token: null,
  permission: { granted: true, canAskAgain: true },
  permissionError: null,
  permissionGate: null,
};

jest.mock('@/lib/supabase', () => {
  const { createSupabaseMock } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
    '@/test-utils/supabase-mock',
  );
  const client = createSupabaseMock(() => {
    if (!mockState.db) throw new Error('mock db not set');
    return mockState.db;
  });
  return {
    startAuthAutoRefresh: () => () => undefined,
    supabase: {
      ...client,
      channel: () => {
        mockState.channelCalls += 1;
        const ch = {
          on: () => ch,
          subscribe: () => ch,
        };
        return ch;
      },
    },
  };
});

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/features/auth', () => ({
  useSession: () => ({
    session: mockState.userId ? { user: { id: mockState.userId } } : null,
  }),
}));
jest.mock('@/features/profile', () => ({
  useMyProfile: () => ({ status: 'ready', profile: { verification_status: 'verified' } }),
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: { extra: { eas: { projectId: 'project' } } },
    easConfig: { projectId: 'project' },
  },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: (key: string) => Promise.resolve(key === 'ga.push-token' ? mockState.token : null),
}));
jest.mock('expo-notifications', () => {
  const holder: { handler: NotificationHandler | null } = { handler: null };
  return {
    holder,
    IosAlertStyle: { NONE: 0, BANNER: 1, ALERT: 2 },
    setNotificationHandler: (handler: NotificationHandler) => {
      holder.handler = handler;
    },
    getPermissionsAsync: async () => {
      if (mockState.permissionGate) await mockState.permissionGate;
      if (mockState.permissionError) throw mockState.permissionError;
      return mockState.permission;
    },
  };
});

const { createMockDb } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
  '@/test-utils/supabase-mock',
);

const TOKEN = 'ExponentPushToken[abc123456789]';
let sequence = 0;
const originalOS = Platform.OS;

function db(): MockDb {
  if (!mockState.db) throw new Error('mock db not set');
  return mockState.db;
}

function Probe() {
  const { banner, unread, refresh } = useNotifications();
  useEffect(() => {
    mockState.refresh = refresh;
  }, [refresh]);
  return (
    <>
      <Text testID="banner">{banner?.title ?? 'none'}</Text>
      <Text testID="unread">{unread === null ? 'loading' : String(unread)}</Text>
    </>
  );
}

function tree() {
  return (
    <NotificationsProvider>
      <Probe />
    </NotificationsProvider>
  );
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function makeNotification(overrides: Partial<Notification> = {}): Notification {
  sequence += 1;
  return {
    id: `notification-${sequence}`,
    user_id: 'u1',
    university_id: 'csu',
    category: 'yard',
    title: `Alert ${sequence}`,
    body: 'Something happened.',
    data: {},
    read_at: null,
    // 6:00 AM in New York.
    created_at: '2026-12-07T11:00:00Z',
    ...overrides,
  };
}

async function insert(item: Notification) {
  db().tables.notifications = [...(db().tables.notifications ?? []), item];
  await act(async () => {
    mockState.refresh?.();
  });
  await flush();
}

async function receivePush(id: string) {
  const { holder } = jest.requireMock<{ holder: { handler: NotificationHandler | null } }>(
    'expo-notifications',
  );
  if (!holder.handler) throw new Error('notification handler not set');
  const handler = holder.handler;
  let behavior: unknown;
  await act(async () => {
    behavior = await handler.handleNotification({
      date: Date.now(),
      request: {
        identifier: `push-${id}`,
        content: { data: { notification_id: id, route: '/yard' } },
        trigger: { type: 'push' },
      },
    } as unknown as PushNotification);
  });
  return behavior;
}

function banner() {
  return screen.getByTestId('banner').props.children as string;
}

function setProject(enabled: boolean) {
  const constants = Constants as unknown as {
    expoConfig: { extra: { eas?: { projectId: string } } };
    easConfig: { projectId: string } | null;
  };
  constants.expoConfig.extra = enabled ? { eas: { projectId: 'project' } } : {};
  constants.easConfig = enabled ? { projectId: 'project' } : null;
}

function setPlatform(os: typeof Platform.OS) {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
}

beforeEach(async () => {
  setPlatform('ios');
  mockState.userId = 'u1';
  mockState.channelCalls = 0;
  mockState.refresh = null;
  mockState.token = TOKEN;
  setProject(true);
  mockState.permission = {
    granted: true,
    canAskAgain: true,
    ios: { allowsAlert: true, alertStyle: 1 },
  };
  mockState.permissionError = null;
  mockState.permissionGate = null;
  mockState.db = createMockDb({
    tables: {
      notifications: [],
      notification_settings: [],
      notification_preferences: [],
      push_tokens: [{ id: 'token-1', user_id: 'u1', token: TOKEN, disabled_at: null }],
      profiles: [{ id: 'u1', university_id: 'csu' }],
      universities: [{ id: 'csu', timezone: 'America/New_York' }],
    },
  });
});

afterEach(async () => {
  await cleanup();
  setPlatform(originalOS);
  jest.restoreAllMocks();
});

describe('foreground push banners', () => {
  it('shows the system banner, keeps the notification list and sound, and skips the duplicate', async () => {
    await render(tree());
    const item = makeNotification();
    await insert(item);
    expect(banner()).toBe('none');

    await expect(receivePush(item.id)).resolves.toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
    await flush();
    expect(banner()).toBe('none');
    expect(screen.getByTestId('unread').props.children).toBe('1');
  });

  it('does not show an in-app banner when the push arrives before Realtime', async () => {
    mockState.token = null;
    await render(tree());
    const item = makeNotification();
    await receivePush(item.id);
    await insert(item);
    expect(banner()).toBe('none');
  });

  it('removes a matching fallback banner when its push arrives, but not a different one', async () => {
    mockState.token = null;
    await render(tree());
    const item = makeNotification();
    await insert(item);
    expect(banner()).toBe(item.title);

    await receivePush('another-notification');
    expect(banner()).toBe(item.title);
    await receivePush(item.id);
    expect(banner()).toBe('none');
  });

  it.each([
    [
      'permission is denied',
      () => {
        mockState.permission = { granted: false, canAskAgain: false };
      },
    ],
    [
      'there is no token',
      () => {
        mockState.token = null;
      },
    ],
    [
      'the build has no push project',
      () => {
        setProject(false);
      },
    ],
    [
      'iPhone alerts are turned off',
      () => {
        mockState.permission.ios = { allowsAlert: false, alertStyle: 0 };
      },
    ],
    [
      'the iPhone banner style is none',
      () => {
        mockState.permission.ios = { allowsAlert: true, alertStyle: 0 };
      },
    ],
    [
      'the server disabled the token',
      () => {
        db().tables.push_tokens = [
          { id: 'token-1', user_id: 'u1', token: TOKEN, disabled_at: '2026-12-07T10:00:00Z' },
        ];
      },
    ],
    [
      'the member turned push off',
      () => {
        db().tables.notification_settings = [
          {
            user_id: 'u1',
            push_enabled: false,
            quiet_hours_enabled: false,
            quiet_start: '22:00:00',
            quiet_end: '07:00:00',
          },
        ];
      },
    ],
    [
      'push is turned off for this category',
      () => {
        db().tables.notification_preferences = [
          { user_id: 'u1', category: 'yard', in_app_enabled: true, push_enabled: false },
        ];
      },
    ],
    [
      'it is quiet hours on campus',
      () => {
        db().tables.notification_settings = [
          {
            user_id: 'u1',
            push_enabled: true,
            quiet_hours_enabled: true,
            quiet_start: '22:00:00',
            quiet_end: '07:00:00',
          },
        ];
      },
    ],
  ])('shows the in-app fallback when %s', async (_name, arrange) => {
    arrange();
    await render(tree());
    const item = makeNotification();
    await insert(item);
    expect(banner()).toBe(item.title);
  });

  it('uses the system banner outside quiet hours', async () => {
    db().tables.notification_settings = [
      {
        user_id: 'u1',
        push_enabled: true,
        quiet_hours_enabled: true,
        quiet_start: '22:00:00',
        quiet_end: '07:00:00',
      },
    ];
    await render(tree());
    await insert(makeNotification({ created_at: '2026-12-07T17:00:00Z' }));
    expect(banner()).toBe('none');
  });

  it('checks the current permission for each notification', async () => {
    await render(tree());
    await insert(makeNotification());
    expect(banner()).toBe('none');
    mockState.permission = { granted: false, canAskAgain: false };
    const next = makeNotification();
    await insert(next);
    expect(banner()).toBe(next.title);
  });

  it('logs a failed check and shows the in-app fallback', async () => {
    const error = new Error('permission check failed');
    mockState.permissionError = error;
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await render(tree());
    const item = makeNotification();
    await insert(item);
    expect(banner()).toBe(item.title);
    expect(log).toHaveBeenCalledWith(
      '[GetActive] Checking system notification banners failed',
      error,
    );
  });

  it('cancels a pending in-app banner if the push arrives during the check', async () => {
    mockState.token = null;
    let release = () => {};
    mockState.permissionGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await render(tree());
    const item = makeNotification();
    await insert(item);
    await receivePush(item.id);
    await act(async () => release());
    await flush();
    expect(banner()).toBe('none');
  });

  it('cancels a pending in-app banner if the notification is read', async () => {
    mockState.token = null;
    let release = () => {};
    mockState.permissionGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await render(tree());
    const item = makeNotification();
    await insert(item);
    db().tables.notifications = [{ ...item, read_at: '2026-12-07T11:00:01Z' }];
    await act(async () => {
      mockState.refresh?.();
    });
    await flush();
    await act(async () => {
      release();
    });
    await flush();
    expect(banner()).toBe('none');
  });

  it('does not show a pending banner from a previous signed-in account', async () => {
    mockState.token = null;
    let release = () => {};
    mockState.permissionGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const view = await render(tree());
    await insert(makeNotification());
    mockState.userId = 'u2';
    await view.rerender(tree());
    mockState.userId = 'u1';
    await view.rerender(tree());
    await act(async () => release());
    await flush();
    expect(banner()).toBe('none');
  });

  it('deduplicates on Android when push is registered', async () => {
    setPlatform('android');
    mockState.permission = { granted: true, canAskAgain: true };
    await render(tree());
    await insert(makeNotification());
    expect(banner()).toBe('none');
    mockState.token = null;
    const next = makeNotification();
    await insert(next);
    expect(banner()).toBe(next.title);
  });

  it('keeps the in-app banner on web', async () => {
    setPlatform('web');
    await render(tree());
    const item = makeNotification();
    await insert(item);
    expect(banner()).toBe(item.title);
  });

  it('never opens a per-user Supabase Realtime channel (F-09 scale fix)', async () => {
    await render(tree());
    await flush();
    const item = makeNotification();
    await insert(item);
    expect(mockState.channelCalls).toBe(0);
    expect(screen.getByTestId('unread').props.children).toBe('1');
  });
});
