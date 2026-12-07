import { EmptyState, Screen, Text } from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';
import { useTheme } from '@/theme';

export default function SocialScreen() {
  const { colors } = useTheme();
  return (
    <Screen inTabBar>
      <Text variant="title">Social</Text>
      <EmptyState
        icon="people-outline"
        iconColor={colors.accent.orange}
        title="No posts yet"
        message={`Posts from Active Members, Faculty, Staff and Active Alum, plus Friend Finder and Next Door, arrive in ${phaseLabel(7)}.`}
      />
    </Screen>
  );
}
