/**
 * Event songs from Apple's iTunes Search API: free, keyless, no account or card.
 * https://itunes.apple.com/search?media=music&entity=song
 */

export interface EventSong {
  trackId: number;
  trackName: string;
  artistName: string;
  artworkUrl: string;
  previewUrl: string;
  /** Apple Music page for the full song. */
  trackViewUrl: string;
  /** Spotify link (resolved track link, or the open.spotify.com search fallback). */
  spotifyUrl?: string | null;
  /** YouTube Music link, when a resolver found one. */
  youtubeMusicUrl?: string | null;
}

export interface SongColumns {
  song_track_id: number | null;
  song_name: string | null;
  song_artist: string | null;
  song_artwork_url: string | null;
  song_preview_url: string | null;
  song_apple_music_url: string | null;
  song_spotify_url: string | null;
  song_youtube_music_url: string | null;
}

const SEARCH_URL = 'https://itunes.apple.com/search';

function hostOf(url: string): string | null {
  const m = /^https:\/\/([^/?#\s]+)/i.exec(url);
  return m ? m[1]!.toLowerCase() : null;
}

function hostIs(url: string, domain: string): boolean {
  const h = hostOf(url);
  return h !== null && (h === domain || h.endsWith('.' + domain));
}

/** Same host rules as the database checks (migration 20261207008100). */
export function isApplePreviewUrl(url: string): boolean {
  return url.length <= 1000 && hostIs(url, 'itunes.apple.com');
}
export function isAppleArtworkUrl(url: string): boolean {
  return url.length <= 1000 && hostIs(url, 'mzstatic.com');
}
export function isAppleMusicUrl(url: string): boolean {
  const h = hostOf(url);
  return url.length <= 1000 && (h === 'music.apple.com' || h === 'itunes.apple.com');
}

/** Turns one iTunes Search result into a song, or null if it isn't a usable, Apple-hosted song. */
export function parseSongResult(raw: unknown): EventSong | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const trackId = typeof r.trackId === 'number' ? r.trackId : null;
  const trackName = typeof r.trackName === 'string' ? r.trackName.trim() : '';
  const artistName = typeof r.artistName === 'string' ? r.artistName.trim() : '';
  const artworkUrl = typeof r.artworkUrl100 === 'string' ? r.artworkUrl100 : '';
  const previewUrl = typeof r.previewUrl === 'string' ? r.previewUrl : '';
  const trackViewUrl = typeof r.trackViewUrl === 'string' ? r.trackViewUrl : '';
  if (!trackId || trackId <= 0 || !trackName || !artistName) return null;
  if (
    !isApplePreviewUrl(previewUrl) ||
    !isAppleArtworkUrl(artworkUrl) ||
    !isAppleMusicUrl(trackViewUrl)
  ) {
    return null;
  }
  return {
    trackId,
    trackName: trackName.slice(0, 300),
    artistName: artistName.slice(0, 300),
    artworkUrl,
    previewUrl,
    trackViewUrl,
  };
}

async function fetchSongs(url: string, signal?: AbortSignal): Promise<EventSong[]> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error('Song search failed (' + res.status + ')');
  const body = (await res.json()) as { results?: unknown[] };
  const seen = new Set<number>();
  const out: EventSong[] = [];
  for (const raw of body.results ?? []) {
    const song = parseSongResult(raw);
    if (song && !seen.has(song.trackId)) {
      seen.add(song.trackId);
      out.push(song);
    }
  }
  return out;
}

export function searchSongs(term: string, signal?: AbortSignal): Promise<EventSong[]> {
  const q = new URLSearchParams({ term: term.trim(), media: 'music', entity: 'song', limit: '25' });
  return fetchSongs(SEARCH_URL + '?' + q.toString(), signal);
}

/** A few suggested songs for the chips under "Add audio" (current popular songs, US store). */
export async function suggestedSongs(signal?: AbortSignal): Promise<EventSong[]> {
  return (await searchSongs('top hits', signal)).slice(0, 6);
}

export function songFromEvent(e: Partial<SongColumns> | null | undefined): EventSong | null {
  if (
    !e ||
    e.song_track_id == null ||
    !e.song_name ||
    !e.song_artist ||
    !e.song_artwork_url ||
    !e.song_preview_url ||
    !e.song_apple_music_url
  ) {
    return null;
  }
  return {
    trackId: e.song_track_id,
    trackName: e.song_name,
    artistName: e.song_artist,
    artworkUrl: e.song_artwork_url,
    previewUrl: e.song_preview_url,
    trackViewUrl: e.song_apple_music_url,
    spotifyUrl: e.song_spotify_url ?? null,
    youtubeMusicUrl: e.song_youtube_music_url ?? null,
  };
}

export function songToColumns(song: EventSong | null): SongColumns {
  return {
    song_track_id: song?.trackId ?? null,
    song_name: song?.trackName ?? null,
    song_artist: song?.artistName ?? null,
    song_artwork_url: song?.artworkUrl ?? null,
    song_preview_url: song?.previewUrl ?? null,
    song_apple_music_url: song?.trackViewUrl ?? null,
    song_spotify_url: song ? (song.spotifyUrl ?? spotifySearchUrl(song)) : null,
    song_youtube_music_url: song?.youtubeMusicUrl ?? null,
  };
}

/** Larger artwork for the song card (Apple serves any size by changing the file suffix). */
export function artworkAt(url: string, size = 300): string {
  return url.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/' + size + 'x' + size + 'bb.$1');
}

export function isSpotifyUrl(url: string): boolean {
  return url.length <= 1000 && hostOf(url) === 'open.spotify.com';
}
export function isYoutubeMusicUrl(url: string): boolean {
  return url.length <= 1000 && hostOf(url) === 'music.youtube.com';
}

/** Spotify fallback: a Spotify search for the track and artist (no Spotify developer app needed). */
export function spotifySearchUrl(song: Pick<EventSong, 'trackName' | 'artistName'>): string {
  return (
    'https://open.spotify.com/search/' + encodeURIComponent(song.trackName + ' ' + song.artistName)
  );
}

const SONGLINK_URL = 'https://api.song.link/v1-alpha.1/links';
/** Public song.link allowed ~10 requests a minute; stay well under it. */
const SONGLINK_MIN_GAP_MS = 6500;
let lastSongLinkAt = 0;
let songLinkUnavailable = false;

/**
 * Looks up Spotify and YouTube Music links for an Apple Music song with the Odesli / song.link API.
 * The public API was retired on July 31, 2026 and answers 401 PUBLIC_API_ACCESS_DEPRECATED; in that
 * case (or on any error or rate limit) this returns the Spotify search fallback and no YouTube
 * Music link, so the YouTube Music button is hidden instead of broken.
 */
export async function resolveSongLinks(song: EventSong): Promise<EventSong> {
  const fallback: EventSong = {
    ...song,
    spotifyUrl: spotifySearchUrl(song),
    youtubeMusicUrl: null,
  };
  if (songLinkUnavailable) return fallback;
  const now = Date.now();
  if (now - lastSongLinkAt < SONGLINK_MIN_GAP_MS) return fallback;
  lastSongLinkAt = now;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(
      SONGLINK_URL + '?url=' + encodeURIComponent(song.trackViewUrl) + '&userCountry=US',
      { signal: controller.signal },
    );
    if (res.status === 401 || res.status === 404 || res.status === 410) {
      songLinkUnavailable = true;
      return fallback;
    }
    if (!res.ok) return fallback;
    const body = (await res.json()) as {
      linksByPlatform?: Record<string, { url?: string } | undefined>;
    };
    const spotify = body.linksByPlatform?.spotify?.url;
    const youtube = body.linksByPlatform?.youtubeMusic?.url;
    return {
      ...song,
      spotifyUrl: spotify && isSpotifyUrl(spotify) ? spotify : fallback.spotifyUrl,
      youtubeMusicUrl: youtube && isYoutubeMusicUrl(youtube) ? youtube : null,
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
