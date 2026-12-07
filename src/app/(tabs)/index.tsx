import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Badge, Card, EmptyState, Logo, Screen, Text } from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';
import { useTheme } from '@/theme';

export default function HomeScreen() {
  const { colors, spacing } = useTheme();
  return (
    <Screen>
      <View style={[styles.header, { gap: spacing.md }]}>
        <Logo size={40} />
        <Text variant="title">Get Active</Text>
      </View>

      <Card
        onPress={() => router.push('/hype-man')}
        accessibilityLabel="Open HYPE MAN, your campus assistant"
        accentColor={colors.primary}
      >
        <View style={[styles.row, { gap: spacing.md }]}>
          <Ionicons name="chatbubble-ellipses" size={28} color={colors.primary} />
          <View style={styles.flex}>
            <Text variant="subheading">HYPE MAN</Text>
            <Text color="textMuted">Your campus assistant</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
        </View>
      </Card>

      <View style={{ gap: spacing.sm }}>
        <Badge label="Upcoming" tone="blue" />
        <EmptyState
          icon="calendar-outline"
          iconColor={colors.accent.blue}
          title="No events yet"
          message={`Upcoming, recommended and popular events at your university will show up here. Personalized Home arrives in ${phaseLabel(3)}.`}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
