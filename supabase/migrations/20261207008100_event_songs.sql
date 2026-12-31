-- NOTE: the Odesli / song.link public API was retired on July 31, 2026 (it returns 401
-- PUBLIC_API_ACCESS_DEPRECATED), so Spotify links use the open.spotify.com search fallback and
-- YouTube Music links stay empty (button hidden) unless a free resolver becomes available.
-- Event songs (Add audio): a host can attach one song from Apple's free, keyless iTunes Search API.
-- Only the catalog metadata and Apple-hosted preview/link URLs are stored; no audio is uploaded.
-- Columns live on public.events, so the existing row-level security on events applies unchanged.

alter table public.events
  add column song_track_id bigint,
  add column song_name text,
  add column song_artist text,
  add column song_artwork_url text,
  add column song_preview_url text,
  add column song_apple_music_url text,
  add column song_spotify_url text,
  add column song_youtube_music_url text;

alter table public.events
  add constraint events_song_complete check (
    (song_track_id is null and song_name is null and song_artist is null
      and song_artwork_url is null and song_preview_url is null and song_apple_music_url is null
      and song_spotify_url is null and song_youtube_music_url is null)
    or
    (song_track_id is not null and song_name is not null and song_artist is not null
      and song_artwork_url is not null and song_preview_url is not null and song_apple_music_url is not null)
  ),
  add constraint events_song_track_id_positive check (song_track_id is null or song_track_id > 0),
  add constraint events_song_lengths check (
    (song_name is null or char_length(song_name) between 1 and 300)
    and (song_artist is null or char_length(song_artist) between 1 and 300)
  ),
  -- Preview audio must be streamed from Apple's preview host.
  add constraint events_song_preview_host check (
    song_preview_url is null or (
      char_length(song_preview_url) <= 1000
      and song_preview_url ~ '^https://([a-z0-9-]+\.)*itunes\.apple\.com/[^[:space:]]*$'
    )
  ),
  -- Artwork must come from Apple's image CDN.
  add constraint events_song_artwork_host check (
    song_artwork_url is null or (
      char_length(song_artwork_url) <= 1000
      and song_artwork_url ~ '^https://([a-z0-9-]+\.)*mzstatic\.com/[^[:space:]]*$'
    )
  ),
  -- The full-song link must open Apple Music.
  add constraint events_song_apple_music_host check (
    song_apple_music_url is null or (
      char_length(song_apple_music_url) <= 1000
      and song_apple_music_url ~ '^https://(music|itunes)\.apple\.com/[^[:space:]]*$'
    )
  ),
  add constraint events_song_spotify_host check (
    song_spotify_url is null or (
      char_length(song_spotify_url) <= 1000
      and song_spotify_url ~ '^https://open\.spotify\.com/[^[:space:]]*$'
    )
  ),
  add constraint events_song_youtube_music_host check (
    song_youtube_music_url is null or (
      char_length(song_youtube_music_url) <= 1000
      and song_youtube_music_url ~ '^https://music\.youtube\.com/[^[:space:]]*$'
    )
  );

comment on column public.events.song_preview_url is
  'Apple 30-second preview (streamed from itunes.apple.com). Shown with "Provided courtesy of iTunes" and a link to Apple Music.';
