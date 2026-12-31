import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Linking } from 'react-native';
import { SongCard } from '@/components/song-card';
import { ThemeProvider } from '@/theme';

import type { MockDb } from '@/test-utils/supabase-mock';
import { routes } from '@/test-utils/routes';
import { recentLocationsFrom } from '@/components/event-form';
import {
  isApplePreviewUrl,
  parseSongResult,
  songToColumns,
  spotifySearchUrl,
} from '@/features/events';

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

const { createMockDb } = jest.requireActual<typeof import('@/test-utils/supabase-mock')>(
  '@/test-utils/supabase-mock',
);

const CSU = 'csu';
const university = {
  id: CSU,
  name: 'Central State University',
  slug: 'central-state',
  timezone: 'America/New_York',
  is_active: true,
};
const fay = {
  id: 'fay',
  university_id: CSU,
  account_type: 'faculty',
  verification_status: 'verified',
  display_name: 'Fay Faculty',
  username: null,
  avatar_path: null,
  bio: '',
  job_title: null,
  graduation_year: null,
  verified_at: '2026-12-01T00:00:00Z',
  verification_note: null,
  created_at: '',
  updated_at: '',
};

const itunesSong = {
  trackId: 626205222,
  trackName: 'Dance For You',
  artistName: 'Beyoncé',
  artworkUrl100:
    'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/c9/6b/3f/c96b3ff3-9cf6-4ce6-05aa-9f11474bd569/886443938373.jpg/100x100bb.jpg',
  previewUrl:
    'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/ad/db/b7/addbb7a7-198d-8b72-dfe3-3570c13d665f/mzaf_6660447499617120187.plus.aac.p.m4a',
  trackViewUrl: 'https://music.apple.com/us/album/dance-for-you/626204707?i=626205222&uo=4',
};

const rpc = jest.fn<MockDb['rpc']>();

function setup() {
  rpc.mockReset();
  rpc.mockImplementation((name) =>
    Promise.resolve({
      data:
        name === 'my_permissions'
          ? ['events.view', 'events.create', 'events.manage_own'].map((permission) => ({
              permission,
            }))
          : name === 'my_organizations' || name === 'recommended_events' || name === 'search_events'
            ? []
            : null,
      error: null,
    }),
  );
  mockDb.current = createMockDb({
    rpc,
    session: { user: { id: 'fay' }, access_token: 't', refresh_token: 'r' },
    tables: {
      profiles: [fay],
      universities: [university],
      interests: [{ key: 'basketball', label: 'Basketball', category: 'sports', sort_order: 1 }],
      profile_interests: [],
      notifications: [],
      events: [],
      event_features: [],
      event_reminder_preferences: [],
      notification_preferences: [],
      event_registrations: [],
    },
  });
}

beforeEach(() => {
  setup();
  jest.spyOn(globalThis, 'fetch').mockImplementation((async (input: unknown) => {
    const url = String(input);
    if (url.startsWith('https://itunes.apple.com/search')) {
      return { ok: true, status: 200, json: async () => ({ results: [itunesSong] }) } as Response;
    }
    if (url.startsWith('https://api.song.link/')) {
      return {
        ok: false,
        status: 401,
        json: async () => ({ statusCode: 401, code: 'PUBLIC_API_ACCESS_DEPRECATED' }),
      } as Response;
    }
    throw new Error('Unexpected fetch ' + url);
  }) as typeof fetch);
});

describe('Host an event step flow', () => {
  it('starts on the cover step and moves to details with Next', async () => {
    await renderRouter(routes, { initialUrl: '/events/new' });
    expect(await screen.findByTestId('event-step-cover')).toBeTruthy();
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(screen.queryByText('Post')).toBeNull();
    await fireEvent.press(screen.getByTestId('event-step-next'));
    expect(await screen.findByTestId('event-step-details')).toBeTruthy();
    expect(screen.getByLabelText('Title')).toBeTruthy();
    expect(screen.getByLabelText('Description')).toBeTruthy();
    expect(screen.getByText('Post')).toBeTruthy();
    expect(screen.getByText('Save draft')).toBeTruthy();
  });

  it('keeps what was typed when going Back from details to the cover and forward again', async () => {
    await renderRouter(routes, { initialUrl: '/events/new' });
    await fireEvent.press(await screen.findByTestId('event-step-next'));
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Study Jam');
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(await screen.findByTestId('event-step-cover')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('event-step-next'));
    expect((await screen.findByLabelText('Title')).props.value).toBe('Study Jam');
  });

  it('checks required fields on Post and saves nothing until they are filled', async () => {
    await renderRouter(routes, { initialUrl: '/events/new' });
    await fireEvent.press(await screen.findByTestId('event-step-next'));
    await fireEvent.press(screen.getByText('Post'));
    expect(screen.getByText('Check the highlighted fields.')).toBeTruthy();
    expect(screen.getByText('Choose a category.')).toBeTruthy();
    expect(mockDb.current?.writes).toHaveLength(0);
  });
});

describe('Event songs', () => {
  it('accepts only Apple-hosted preview URLs', () => {
    expect(isApplePreviewUrl(itunesSong.previewUrl)).toBe(true);
    expect(isApplePreviewUrl('https://evil.example.com/itunes.apple.com/a.m4a')).toBe(false);
    expect(isApplePreviewUrl('http://audio-ssl.itunes.apple.com/a.m4a')).toBe(false);
    expect(
      parseSongResult({ ...itunesSong, previewUrl: 'https://cdn.example.com/a.m4a' }),
    ).toBeNull();
    expect(parseSongResult(itunesSong)?.trackName).toBe('Dance For You');
  });

  it('falls back to a Spotify search link and stores no YouTube Music link', () => {
    const song = parseSongResult(itunesSong)!;
    expect(spotifySearchUrl(song)).toBe(
      'https://open.spotify.com/search/' + encodeURIComponent('Dance For You Beyoncé'),
    );
    const cols = songToColumns(song);
    expect(cols.song_spotify_url).toBe(spotifySearchUrl(song));
    expect(cols.song_youtube_music_url).toBeNull();
    expect(songToColumns(null).song_track_id).toBeNull();
  });

  it('builds distinct recent locations from the host’s own events', () => {
    const rows = [
      {
        location_name: 'Library',
        location_address: '1 Library Way',
        location_latitude: null,
        location_longitude: null,
      },
      {
        location_name: 'library',
        location_address: '1 Library Way',
        location_latitude: null,
        location_longitude: null,
      },
      {
        location_name: 'Gym',
        location_address: '2 Court St',
        location_latitude: 1,
        location_longitude: 2,
      },
    ];
    expect(recentLocationsFrom(rows).map((r) => r.name)).toEqual(['Library', 'Gym']);
  });

  it('lets a host pick a song from Add audio, saves it with the event, and shows it on the event page', async () => {
    await renderRouter(routes, { initialUrl: '/events/new' });
    await fireEvent.press(await screen.findByTestId('event-step-next'));
    expect(await screen.findByTestId('event-row-audio')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('event-row-audio'));
    await fireEvent.changeText(await screen.findByLabelText('Search songs'), 'beyonce');
    await fireEvent.press(await screen.findByLabelText('Use Dance For You by Beyoncé'));
    expect(await screen.findByTestId('event-form-song')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Title'), 'Study Jam');
    await fireEvent.changeText(screen.getByLabelText('Description'), 'Group study in the commons.');
    await fireEvent.press(screen.getByLabelText('Academics'));
    await fireEvent.press(screen.getByTestId('event-row-when'));
    await fireEvent.press(screen.getByLabelText('Starts'));
    await fireEvent.press(screen.getByText('Done'));
    await fireEvent.press(screen.getByTestId('event-row-location'));
    await fireEvent.changeText(screen.getByLabelText('Location'), 'Library');
    await fireEvent.changeText(screen.getByLabelText('Address'), '1 Library Way, Chicago');
    await fireEvent.press(screen.getByText('Done'));
    await fireEvent.press(screen.getByText('Post'));
    await waitFor(() =>
      expect(mockDb.current?.writes.some((w) => w.table === 'events' && w.op === 'insert')).toBe(
        true,
      ),
    );
    const insert = mockDb.current?.writes.find((w) => w.table === 'events' && w.op === 'insert');
    expect(insert?.values).toEqual(
      expect.objectContaining({
        song_track_id: 626205222,
        song_name: 'Dance For You',
        song_artist: 'Beyoncé',
        song_preview_url: itunesSong.previewUrl,
        song_apple_music_url: itunesSong.trackViewUrl,
        song_spotify_url:
          'https://open.spotify.com/search/' + encodeURIComponent('Dance For You Beyoncé'),
        song_youtube_music_url: null,
      }),
    );
  });

  it('removes a chosen song', async () => {
    await renderRouter(routes, { initialUrl: '/events/new' });
    await fireEvent.press(await screen.findByTestId('event-step-next'));
    await fireEvent.press(await screen.findByTestId('event-row-audio'));
    await fireEvent.changeText(await screen.findByLabelText('Search songs'), 'beyonce');
    await fireEvent.press(await screen.findByLabelText('Use Dance For You by Beyoncé'));
    await fireEvent.press(await screen.findByLabelText('Remove Dance For You'));
    expect(screen.queryByTestId('event-form-song')).toBeNull();
  });
});

describe('Song card on the event page', () => {
  it('shows play/pause, artist credit and Listen on buttons, hiding YouTube Music when missing', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    const song = parseSongResult(itunesSong)!;
    await renderRouter(
      {
        index: () => (
          <ThemeProvider scheme="dark">
            <SongCard song={song} />
          </ThemeProvider>
        ),
      },
      { initialUrl: '/' },
    );
    expect(await screen.findByText('Beyoncé')).toBeTruthy();
    expect(screen.getByText('30-second preview provided courtesy of iTunes')).toBeTruthy();
    expect(screen.getByLabelText('Play preview of Dance For You')).toBeTruthy();
    expect(screen.getByLabelText('Listen on Apple Music')).toBeTruthy();
    expect(screen.getByLabelText('Listen on Spotify')).toBeTruthy();
    expect(screen.queryByLabelText('Listen on YouTube Music')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Listen on Spotify'));
    expect(open).toHaveBeenCalledWith(spotifySearchUrl(song));
    open.mockRestore();
  });
});
