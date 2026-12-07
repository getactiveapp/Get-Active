import { EmptyState, Screen, Text } from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';
import { useTheme } from '@/theme';

export default function EventsScreen() {
  const { colors } = useTheme();
  return (
    <Screen>
      <Text variant="title">Events</Text>
      <EmptyState
        icon="calendar-outline"
        iconColor={colors.accent.green}
        title="No events to show"
        message={`Discover, search, filter and register for campus events, then tap I’m Going. Built in ${phaseLabel(4)}.`}
      />
    </Screen>
  );
}
