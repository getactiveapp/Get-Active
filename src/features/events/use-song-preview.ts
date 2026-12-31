import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { AppState } from 'react-native';

let audioModeSet = false;

/**
 * Plays one Apple 30-second preview at a time, streamed (never downloaded or cached by the app,
 * per Apple's promotional-content terms). Playback stops when the screen loses focus, the app
 * goes to the background, or the component unmounts.
 */
export function useSongPreview(previewUrl: string | null) {
  // downloadFirst: false keeps the preview streamed from Apple.
  const player = useAudioPlayer(previewUrl ? { uri: previewUrl } : null, { downloadFirst: false });
  const status = useAudioPlayerStatus(player);
  const stop = useCallback(() => {
    try {
      player.pause();
    } catch {
      // The native player may already be released while the screen closes.
    }
  }, [player]);

  useFocusEffect(
    useCallback(() => {
      const sub = AppState.addEventListener('change', (state) => {
        if (state !== 'active') stop();
      });
      return () => {
        sub.remove();
        stop();
      };
    }, [stop]),
  );

  useEffect(() => stop, [stop, previewUrl]);

  const toggle = useCallback(() => {
    if (!previewUrl) return;
    if (status.playing) {
      player.pause();
      return;
    }
    if (!audioModeSet) {
      audioModeSet = true;
      // Play even when the iPhone is on silent, like other media apps; never in the background.
      setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false }).catch(() => {
        audioModeSet = false;
      });
    }
    if (status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration)) {
      void player.seekTo(0);
    }
    player.play();
  }, [
    player,
    previewUrl,
    status.playing,
    status.didJustFinish,
    status.duration,
    status.currentTime,
  ]);

  const play = useCallback(() => {
    if (!previewUrl) return;
    if (!audioModeSet) {
      audioModeSet = true;
      setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false }).catch(() => {
        audioModeSet = false;
      });
    }
    player.play();
  }, [previewUrl, player]);

  return {
    playing: status.playing,
    loading: status.isBuffering && !status.playing,
    toggle,
    play,
    stop,
  };
}
