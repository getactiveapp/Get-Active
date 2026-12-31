import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Linking, Pressable, View } from 'react-native';

import { Text } from '@/components/ui';
import {
  artworkAt,
  isSpotifyUrl,
  isYoutubeMusicUrl,
  spotifySearchUrl,
  useSongPreview,
  type EventSong,
} from '@/features/events';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

export interface SongCardProps {
  song: EventSong;
  /** Show a Remove button (song search / form). */
  onRemove?: () => void;
  onOpenError?: () => void;
  compact?: boolean;
  testID?: string;
}

/**
 * Song card: artwork, title, artist credit, play/pause for the official 30-second preview,
 * and a link to the full song on Apple Music. Attribution follows Apple's Search API terms:
 * previews are promotional content "provided courtesy of iTunes" and sit next to the store link.
 */
export function SongCard({ song, onRemove, onOpenError, compact = false, testID }: SongCardProps) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  const preview = useSongPreview(song.previewUrl);
  const art = compact ? 48 : 64;

  function open(url: string, service: string) {
    // https links open the service's app if installed, otherwise its web page in the browser
    // (same on iPhone and Android).
    Linking.openURL(url).catch((e: unknown) => {
      logger.warn('Opening ' + service + ' failed', e);
      onOpenError?.();
    });
  }
  const spotify =
    song.spotifyUrl && isSpotifyUrl(song.spotifyUrl) ? song.spotifyUrl : spotifySearchUrl(song);
  const youtube =
    song.youtubeMusicUrl && isYoutubeMusicUrl(song.youtubeMusicUrl) ? song.youtubeMusicUrl : null;
  const links: {
    label: string;
    url: string;
    icon: 'logo-apple' | 'musical-notes' | 'logo-youtube';
  }[] = [
    { label: 'Apple Music', url: song.trackViewUrl, icon: 'logo-apple' },
    { label: 'Spotify', url: spotify, icon: 'musical-notes' },
    ...(youtube ? [{ label: 'YouTube Music', url: youtube, icon: 'logo-youtube' as const }] : []),
  ];

  return (
    <View
      testID={testID}
      style={{
        gap: spacing.sm,
        padding: spacing.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          gap: spacing.md,
          padding: spacing.md,
          alignItems: 'center',
        }}
      >
        <Image
          source={{ uri: artworkAt(song.artworkUrl, 300) }}
          accessibilityLabel={song.trackName + ' album artwork'}
          style={{
            width: art,
            height: art,
            borderRadius: radius.md,
            backgroundColor: colors.surfaceAlt,
          }}
          contentFit="cover"
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {song.trackName}
          </Text>
          <Text variant="caption" color="textSecondary" numberOfLines={1}>
            {song.artistName}
          </Text>
          <Text variant="caption" color="textMuted">
            30-second preview provided courtesy of iTunes
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            (preview.playing ? 'Pause preview of ' : 'Play preview of ') + song.trackName
          }
          accessibilityState={{ busy: preview.loading }}
          onPress={preview.toggle}
          style={({ pressed }) => ({
            width: minTouchTarget,
            height: minTouchTarget,
            borderRadius: minTouchTarget / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.primaryPressed : colors.primary,
          })}
        >
          <Ionicons
            name={preview.playing ? 'pause' : 'play'}
            size={22}
            color={colors.onPrimary}
            style={preview.playing ? undefined : { marginLeft: 2 }}
          />
        </Pressable>
        {onRemove ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={'Remove ' + song.trackName}
            onPress={() => {
              preview.stop();
              onRemove();
            }}
            hitSlop={6}
            style={{
              width: 36,
              height: minTouchTarget,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="close-circle" size={24} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {links.map((l) => (
          <Pressable
            key={l.label}
            accessibilityRole="link"
            accessibilityLabel={'Listen on ' + l.label}
            onPress={() => open(l.url, l.label)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.xs,
              minHeight: 36,
              paddingHorizontal: spacing.md,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surfaceAlt : colors.background,
            })}
          >
            <Ionicons name={l.icon} size={15} color={colors.text} />
            <Text variant="caption" style={{ fontWeight: '700' }}>
              {'Listen on ' + l.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
