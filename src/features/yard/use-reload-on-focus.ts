import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';

/** Reloads when the screen comes back into focus (not on the first focus). */
export function useReloadOnFocus(reload: () => void) {
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
}
