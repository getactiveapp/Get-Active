import { router } from 'expo-router';
import { View } from 'react-native';

import { Button, Notice, Screen, Text } from '@/components/ui';
import { useTheme } from '@/theme';

import type { LegalDocument } from './content';

export function leaveLegalScreen() {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace('/');
  }
}

/** Renders a Privacy Policy / Terms document. Available signed in or out (spec §55). */
export function LegalDocumentView({ doc }: { doc: LegalDocument }) {
  const { spacing } = useTheme();
  return (
    <Screen scroll>
      <Text variant="title" accessibilityRole="header">
        {doc.title}
      </Text>
      <Notice tone="info" message={doc.status} />
      <Text variant="caption" color="textMuted">
        Last updated: {doc.updated}
      </Text>
      {doc.sections.map((s) => (
        <View key={s.heading} style={{ gap: spacing.sm }}>
          <Text variant="subheading" accessibilityRole="header">
            {s.heading}
          </Text>
          {s.paragraphs.map((p) => (
            <Text key={p}>{p}</Text>
          ))}
        </View>
      ))}
      <View style={{ paddingTop: spacing.md }}>
        <Button label="Done" variant="outline" onPress={leaveLegalScreen} />
      </View>
    </Screen>
  );
}
