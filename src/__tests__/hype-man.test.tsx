import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import type { MockDb } from '@/test-utils/supabase-mock';
import { routes } from '@/test-utils/routes';
import { ThemeProvider } from '@/theme';

const mockDb: { current: MockDb | null } = { current: null };

jest.mock('@/lib/supabase', () => {
  const { createSupabaseMock } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
    '@/test-utils/supabase-mock',
  );
  return {
    supabase: createSupabaseMock(() => {
      if (!mockDb.current) throw new Error('mock db not set');
      return mockDb.current;
    }),
    startAuthAutoRefresh: () => () => undefined,
  };
});

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    getItemAsync: (k: string) => Promise.resolve(store.get(k) ?? null),
    setItemAsync: (k: string, v: string) => Promise.resolve(void store.set(k, v)),
    deleteItemAsync: (k: string) => Promise.resolve(void store.delete(k)),
  };
});

const { createMockDb } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
  '@/test-utils/supabase-mock',
);

const CSU = 'csu';
const me = {
  id: 'ana',
  university_id: CSU,
  account_type: 'student',
  verification_status: 'verified',
  display_name: 'Ana Student',
  username: null,
  avatar_path: null,
  bio: '',
  job_title: null,
  graduation_year: null,
  major: null,
  verified_at: '2026-12-01T00:00:00Z',
  verification_note: null,
  created_at: '',
  updated_at: '',
};
const university = {
  id: CSU,
  name: 'Central State University',
  short_name: 'CSU',
  slug: 'central-state',
  city: 'Wilberforce',
  state: 'OH',
  timezone: 'America/New_York',
  is_active: true,
  created_at: '',
  updated_at: '',
};

const EVENT = {
  ref: 'event:e1',
  kind: 'campus',
  id: 'e1',
  title: 'Homecoming Kickoff',
  starts_at: '2026-12-09T00:00:00Z',
  ends_at: '2026-12-09T03:00:00Z',
  time_zone: 'America/New_York',
  location_name: 'The Yard',
  host_name: 'CSU',
  university_name: null,
  going_count: 42,
  status: 'published',
};
const ANSWER = {
  version: 1,
  facts: [
    {
      text: 'Homecoming Kickoff starts at 7:00 PM at The Yard.',
      sources: [{ ref: 'event:e1', type: 'event', label: 'Homecoming Kickoff' }],
    },
    {
      text: "It's 41°F and clear on campus.",
      sources: [{ ref: 'weather:campus', type: 'weather', label: 'Open-Meteo · CSU' }],
    },
  ],
  suggestions: ['42 people are going, so get there 15 minutes early.'],
  events: [EVENT],
  unstructured: false,
  trimmed: false,
};

type Call = { name: string; body: Record<string, unknown> };

function setup(opts: {
  invoke: (body: Record<string, unknown>) => { status: number; body: unknown };
  perms?: string[];
  conversations?: Record<string, unknown>[];
  messages?: Record<string, unknown>[];
}) {
  const calls: Call[] = [];
  mockDb.current = createMockDb({
    rpc: (name) =>
      Promise.resolve({
        data:
          name === 'my_permissions'
            ? (opts.perms ?? ['hypeman.use', 'community.next_door']).map((permission) => ({
                permission,
              }))
            : null,
        error: null,
      }),
    session: { user: { id: me.id }, access_token: 't', refresh_token: 'r' },
    tables: {
      profiles: [me],
      universities: [university],
      hype_man_conversations: opts.conversations ?? [],
      hype_man_messages: opts.messages ?? [],
      notifications: [],
    },
    invoke: (name, body) => {
      calls.push({ name, body: body as Record<string, unknown> });
      return Promise.resolve(opts.invoke(body as Record<string, unknown>));
    },
  });
  return calls;
}

const configured =
  (extra: (b: Record<string, unknown>) => { status: number; body: unknown } | null) =>
  (b: Record<string, unknown>) =>
    b.action === 'status'
      ? {
          status: 200,
          body: { status: 'ok', configured: true, limits: { max_message_chars: 500, per_day: 60 } },
        }
      : (extra(b) ?? { status: 500, body: {} });

const answered = (id: string, answer: unknown) =>
  configured((b) =>
    b.action === 'ask'
      ? {
          status: 200,
          body: {
            status: 'answered',
            conversation_id: 'c1',
            remaining_today: 59,
            message: { id, role: 'assistant', content: 'x', answer, created_at: '' },
          },
        }
      : null,
  );

beforeEach(() => {
  mockDb.current = null;
});

describe('HYPE MAN', () => {
  it('shows an honest not-set-up state with the starter questions when no AI provider is configured', async () => {
    const calls = setup({
      invoke: () => ({
        status: 200,
        body: { status: 'ok', configured: false, limits: { max_message_chars: 500 } },
      }),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    expect(await screen.findByText('HYPE MAN isn’t set up yet')).toBeTruthy();
    expect(screen.getByText(/Nothing you type here is sent anywhere/)).toBeTruthy();
    expect(
      screen.getByLabelText('What’s happening on campus tonight? (not available yet)'),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(
        'What’s happening around campus at nearby schools? (not available yet)',
      ),
    ).toBeTruthy();
    // No question box, no fake answers.
    expect(screen.queryByLabelText('Ask HYPE MAN')).toBeNull();
    expect(screen.queryByText('AI suggestion')).toBeNull();
    expect(calls.map((c) => c.body.action)).toEqual(['status']);
    expect(calls[0]!.name).toBe('hype-man');
  });

  it('hides the Next Door starter for members without Next Door', async () => {
    setup({
      perms: ['hypeman.use'],
      invoke: () => ({ status: 200, body: { status: 'ok', configured: false } }),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    expect(await screen.findByText('HYPE MAN isn’t set up yet')).toBeTruthy();
    expect(screen.queryByText('What’s happening around campus at nearby schools?')).toBeNull();
  });

  it('says so when the account cannot use HYPE MAN', async () => {
    setup({
      invoke: () => ({
        status: 403,
        body: { status: 'not_allowed', error: "HYPE MAN isn't available for your account yet." },
      }),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    expect(await screen.findByText('HYPE MAN isn’t available yet')).toBeTruthy();
  });

  it('shows an error with retry when HYPE MAN cannot be reached', async () => {
    setup({
      invoke: () => ({ status: 500, body: { error: 'HYPE MAN is unavailable right now.' } }),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    expect(await screen.findByText('Couldn’t reach HYPE MAN.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
  });

  it('answers a starter with verified facts (sources), a labeled AI suggestion and an event card', async () => {
    const calls = setup({
      invoke: configured((b) =>
        b.action === 'ask'
          ? {
              status: 200,
              body: {
                status: 'answered',
                conversation_id: 'c1',
                remaining_today: 59,
                message: {
                  id: 'm2',
                  role: 'assistant',
                  content: 'x',
                  answer: ANSWER,
                  created_at: '',
                },
              },
            }
          : null,
      ),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    await fireEvent.press(await screen.findByLabelText('Ask: What’s happening on campus tonight?'));
    expect(
      await screen.findByText('Homecoming Kickoff starts at 7:00 PM at The Yard.'),
    ).toBeTruthy();
    expect(calls[1]!.body).toEqual({
      action: 'ask',
      message: 'What’s happening on campus tonight?',
    });

    const facts = screen.getByTestId('hype-man-facts');
    expect(within(facts).getByText('Verified')).toBeTruthy();
    expect(within(facts).getByLabelText('Source: Get Active · Homecoming Kickoff')).toBeTruthy();
    expect(within(facts).getByLabelText('Source: Open-Meteo · CSU')).toBeTruthy();
    const suggestions = screen.getByTestId('hype-man-suggestions');
    expect(within(suggestions).getByText('AI suggestion')).toBeTruthy();
    expect(
      within(suggestions).getByText('42 people are going, so get there 15 minutes early.'),
    ).toBeTruthy();
    expect(
      within(facts).queryByText('42 people are going, so get there 15 minutes early.'),
    ).toBeNull();
    expect(screen.getByLabelText('Open event Homecoming Kickoff')).toBeTruthy();
    expect(screen.getByText('What’s happening on campus tonight?')).toBeTruthy();
  });

  it('continues the same chat and loads the latest one on open', async () => {
    const calls = setup({
      conversations: [{ id: 'c9', user_id: 'ana', updated_at: '2026-12-08' }],
      messages: [
        {
          id: 'm1',
          conversation_id: 'c9',
          role: 'user',
          content: 'Weather?',
          answer: null,
          created_at: '1',
        },
        {
          id: 'm2',
          conversation_id: 'c9',
          role: 'assistant',
          content: 'Bring a jacket.',
          answer: { ...ANSWER, facts: [], events: [], suggestions: ['Bring a jacket.'] },
          created_at: '2',
        },
      ],
      invoke: configured((b) =>
        b.action === 'ask'
          ? {
              status: 429,
              body: {
                status: 'rate_limited',
                error: "You're asking fast. Give HYPE MAN a minute.",
              },
            }
          : null,
      ),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    expect(await screen.findByText('Bring a jacket.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Ask HYPE MAN'), 'And tomorrow?');
    await fireEvent.press(screen.getByLabelText('Send'));
    expect(await screen.findByText("You're asking fast. Give HYPE MAN a minute.")).toBeTruthy();
    expect(calls[1]!.body).toEqual({
      action: 'ask',
      message: 'And tomorrow?',
      conversation_id: 'c9',
    });
    // The question goes back in the box so it can be sent again.
    expect(screen.getByLabelText('Ask HYPE MAN').props.value).toBe('And tomorrow?');
  });

  it('reports a failed answer honestly', async () => {
    setup({
      invoke: configured((b) =>
        b.action === 'ask'
          ? {
              status: 502,
              body: {
                status: 'failed',
                code: 'provider_error',
                error: "HYPE MAN couldn't answer right now.",
              },
            }
          : null,
      ),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    await fireEvent.changeText(await screen.findByLabelText('Ask HYPE MAN'), 'Hi');
    await fireEvent.press(screen.getByLabelText('Send'));
    expect(await screen.findByText("HYPE MAN couldn't answer right now.")).toBeTruthy();
    expect(screen.queryByText('AI suggestion')).toBeNull();
  });

  it('blocks questions over 500 characters before sending', async () => {
    const calls = setup({ invoke: configured(() => null) });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    await fireEvent.changeText(await screen.findByLabelText('Ask HYPE MAN'), 'a'.repeat(501));
    expect(screen.getByText('Questions can be up to 500 characters (501).')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Send'));
    expect(calls).toHaveLength(1);
  });

  it('deletes all HYPE MAN history from the menu', async () => {
    setup({
      conversations: [{ id: 'c9', user_id: 'ana', updated_at: '2026-12-08' }],
      messages: [
        {
          id: 'm1',
          conversation_id: 'c9',
          role: 'user',
          content: 'Weather?',
          answer: null,
          created_at: '1',
        },
      ],
      invoke: configured(() => null),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    expect(await screen.findByText('Weather?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('HYPE MAN chat options'));
    await fireEvent.press(await screen.findByText('Delete all HYPE MAN history'));
    await waitFor(() => expect(screen.queryByText('Weather?')).toBeNull());
    expect(mockDb.current!.writes).toEqual([
      {
        table: 'hype_man_conversations',
        op: 'delete',
        values: undefined,
        filters: [['eq', 'user_id', 'ana']],
      },
    ]);
    expect(screen.getByText('What’s good? I’m HYPE MAN.')).toBeTruthy();
  });

  it('shows the fixed crisis answer as a safety card with 988 and 911, not as an AI suggestion', async () => {
    setup({
      invoke: answered('3f9a2b1c-0000-4000-8000-000000000001', {
        version: 1,
        facts: [],
        suggestions: ['Call or text 988 any time.', 'If you are in danger, call 911 now.'],
        events: [],
        unstructured: false,
        trimmed: false,
        safety: 'crisis',
      }),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    await fireEvent.press(await screen.findByLabelText('Ask: What’s happening on campus tonight?'));
    const card = await screen.findByTestId('hype-man-safety-crisis');
    expect(within(card).getByText('Call 988')).toBeTruthy();
    expect(within(card).getByText('Call 911')).toBeTruthy();
    expect(screen.queryByTestId('hype-man-suggestions')).toBeNull();
    expect(screen.queryByText('Report reply')).toBeNull();
  });

  it('lets members report a saved reply', async () => {
    setup({ invoke: answered('3f9a2b1c-0000-4000-8000-000000000002', ANSWER) });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    await fireEvent.press(await screen.findByLabelText('Ask: What’s happening on campus tonight?'));
    expect(await screen.findByLabelText('Report this HYPE MAN reply')).toBeTruthy();
  });

  it('shows the privacy message when a question has personal data', async () => {
    setup({
      invoke: configured((b) =>
        b.action === 'ask'
          ? {
              status: 400,
              body: {
                status: 'personal_data',
                error: 'For your privacy, HYPE MAN can’t take phone numbers. Nothing was saved.',
              },
            }
          : null,
      ),
    });
    await renderRouter(routes, { initialUrl: '/hype-man' });
    await fireEvent.press(await screen.findByLabelText('Ask: What’s happening on campus tonight?'));
    expect(
      await screen.findByText(
        'For your privacy, HYPE MAN can’t take phone numbers. Nothing was saved.',
      ),
    ).toBeTruthy();
  });

  it('pre-fills the question box with a question carried over from Search, without sending it', async () => {
    const calls = setup({ invoke: configured(() => null) });
    await renderRouter(routes, {
      initialUrl: '/hype-man?initialPrompt=late%20night%20food',
    });
    const box = await screen.findByLabelText('Ask HYPE MAN');
    expect(box.props.value).toBe('late night food');
    expect(calls.map((c) => c.body.action)).toEqual(['status']);
  });
  it('renders the not-set-up state in light and dark themes', async () => {
    setup({ invoke: () => ({ status: 200, body: { status: 'ok', configured: false } }) });
    for (const scheme of ['light', 'dark'] as const) {
      await renderRouter(routes, {
        initialUrl: '/hype-man',
        wrapper: ({ children }) => <ThemeProvider scheme={scheme}>{children}</ThemeProvider>,
      });
      expect(await screen.findByText('HYPE MAN isn’t set up yet')).toBeTruthy();
      screen.unmount();
    }
  });
});
