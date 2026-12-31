import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SongCard } from '@/components/song-card';
import { Input, Text } from '@/components/ui';
import { searchSongs, useSongPreview, type EventSong } from '@/features/events';
import { logger } from '@/lib/logger';
import { useResponsive, useTheme } from '@/theme';

export interface SongSearchScreenProps {
  visible: boolean;
  selected: EventSong | null;
  onSelect: (song: EventSong | null) => void;
  onClose: () => void;
}

/** Full-screen song search ("Add audio"): search Apple's catalog, preview, pick, or remove. */
export function SongSearchScreen({ visible, selected, onSelect, onClose }: SongSearchScreenProps) {
  const { colors, spacing, radius, minTouchTarget } = useTheme();
  const { horizontalPadding } = useResponsive();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ term: string; songs: EventSong[] }>({ term: '', songs: [] });
  const [failure, setFailure] = useState<{ term: string; message: string } | null>(null);
  const [pendingTerm, setPendingTerm] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<EventSong | null>(null);
  const preview = useSongPreview(previewing?.previewUrl ?? null);

  const close = () => {
    preview.stop();
    setPreviewing(null);
    onClose();
  };

  const term = query.trim();
  const active = visible && term.length >= 2;
  const results = active && found.term === term ? found.songs : [];
  const error = active && failure?.term === term ? failure.message : null;
  const loading = active && pendingTerm === term;

  useEffect(() => {
    if (!visible || term.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setPendingTerm(term);
      searchSongs(term, controller.signal)
        .then((songs) => {
          setFound({ term, songs });
          setFailure(null);
        })
        .catch((e: unknown) => {
          if (controller.signal.aborted) return;
          logger.warn('Song search failed', e);
          setFailure({
            term,
            message: 'We couldn’t search songs right now. Check your connection and try again.',
          });
        })
        .finally(() => {
          if (!controller.signal.aborted) setPendingTerm(null);
        });
    }, 350);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [term, visible]);

  function playRow(song: EventSong) {
    if (previewing?.trackId === song.trackId) {
      preview.toggle();
      return;
    }
    setPreviewing(song);
  }
  // When a new row is chosen, start it once the player has the new source.
  useEffect(() => {
    if (previewing) preview.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewing?.trackId]);

  function choose(song: EventSong) {
    preview.stop();
    onSelect(song);
    onClose();
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={close}
      presentationStyle="fullScreen"
    >
      <SafeAreaView
        style={{ flex: 1, backgroundColor: colors.background }}
        edges={['top', 'bottom', 'left', 'right']}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: horizontalPadding,
            paddingVertical: spacing.sm,
            gap: spacing.sm,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close song search"
            onPress={close}
            hitSlop={10}
            style={{
              minWidth: minTouchTarget,
              minHeight: minTouchTarget,
              justifyContent: 'center',
            }}
          >
            <Ionicons name="close" size={26} color={colors.text} />
          </Pressable>
          <Text
            variant="heading"
            accessibilityRole="header"
            style={{ flex: 1, textAlign: 'center' }}
          >
            Add audio
          </Text>
          <View style={{ minWidth: minTouchTarget }} />
        </View>

        <View
          style={{
            paddingHorizontal: horizontalPadding,
            gap: spacing.md,
            paddingBottom: spacing.sm,
          }}
        >
          {selected ? (
            <SongCard
              testID="song-search-selected"
              song={selected}
              onRemove={() => onSelect(null)}
            />
          ) : null}
          <Input
            label="Search songs"
            placeholder="Song or artist"
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            returnKeyType="search"
          />
        </View>

        {loading ? (
          <ActivityIndicator color={colors.brand} style={{ marginVertical: spacing.md }} />
        ) : null}
        {error ? (
          <Text variant="caption" color="danger" style={{ paddingHorizontal: horizontalPadding }}>
            {error}
          </Text>
        ) : null}
        {!loading && !error && active && !loading && results.length === 0 ? (
          <Text variant="body" color="textMuted" style={{ paddingHorizontal: horizontalPadding }}>
            No songs found. Try another title or artist.
          </Text>
        ) : null}

        <FlatList
          data={results}
          keyExtractor={(s) => String(s.trackId)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: horizontalPadding,
            paddingBottom: spacing.xl,
          }}
          ListFooterComponent={
            results.length ? (
              <Text variant="caption" color="textMuted" style={{ paddingTop: spacing.md }}>
                30-second previews provided courtesy of iTunes.
              </Text>
            ) : undefined
          }
          renderItem={({ item }) => {
            const isPreviewing = previewing?.trackId === item.trackId && preview.playing;
            const isSelected = selected?.trackId === item.trackId;
            return (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                  paddingVertical: spacing.sm,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <Image
                  source={{ uri: item.artworkUrl }}
                  accessibilityLabel={item.trackName + ' album artwork'}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: radius.sm,
                    backgroundColor: colors.surfaceAlt,
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'Use ' + item.trackName + ' by ' + item.artistName}
                  onPress={() => choose(item)}
                  style={{ flex: 1, gap: 2, minHeight: minTouchTarget, justifyContent: 'center' }}
                >
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {item.trackName}
                  </Text>
                  <Text variant="caption" color="textSecondary" numberOfLines={1}>
                    {item.artistName}
                  </Text>
                </Pressable>
                {isSelected ? (
                  <Ionicons name="checkmark-circle" size={20} color={colors.brand} />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    (isPreviewing ? 'Pause preview of ' : 'Play preview of ') + item.trackName
                  }
                  onPress={() => playRow(item)}
                  style={{
                    width: minTouchTarget,
                    height: minTouchTarget,
                    borderRadius: minTouchTarget / 2,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colors.surfaceAlt,
                  }}
                >
                  <Ionicons name={isPreviewing ? 'pause' : 'play'} size={20} color={colors.text} />
                </Pressable>
              </View>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
