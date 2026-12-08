import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { Notice, Text } from '@/components/ui';
import { logger } from '@/lib/logger';
import {
  THEME_PREFERENCE_LABELS,
  THEME_PREFERENCES,
  useTheme,
  type ThemePreference,
} from '@/theme';

/** Profile → Appearance: System / Light / Dark. Saved on this phone only. */
export function AppearanceSetting() {
  const { preference, setPreference, scheme, spacing } = useTheme();
  const [error, setError] = useState<string | null>(null);

  async function choose(next: ThemePreference) {
    setError(null);
    try {
      await setPreference(next);
    } catch (e) {
      logger.error('Saving the Appearance choice failed', e);
      setError('We couldn’t save your choice on this phone. It applies until you close the app.');
    }
  }

  return (
    <View
      style={{ gap: spacing.sm }}
      accessibilityRole="radiogroup"
      accessibilityLabel="Appearance"
    >
      <Text variant="label">Appearance</Text>
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        {THEME_PREFERENCES.map((p) => (
          <Chip
            key={p}
            role="radio"
            label={THEME_PREFERENCE_LABELS[p]}
            selected={preference === p}
            onPress={() => void choose(p)}
          />
        ))}
      </View>
      <Text variant="caption" color="textMuted">
        {preference === 'system'
          ? `Matches your phone’s setting. Right now that’s ${scheme}.`
          : `Always ${scheme} on this phone.`}
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
    </View>
  );
}
