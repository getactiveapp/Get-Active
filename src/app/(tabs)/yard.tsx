import { EmptyState, Screen, Text } from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';
import { useTheme } from '@/theme';

export default function YardScreen() {
  const { colors } = useTheme();
  return (
    <Screen inTabBar>
      <Text variant="title">The Yard</Text>
      <EmptyState
        icon="storefront-outline"
        iconColor={colors.accent.yellow}
        title="No listings yet"
        message={`Buy, sell, trade, give and exchange items and services with your campus. Built in ${phaseLabel(9)}.`}
      />
    </Screen>
  );
}
