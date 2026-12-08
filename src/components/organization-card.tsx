import { router } from 'expo-router';
import { View } from 'react-native';

import { OrgLogo } from '@/components/org-logo';
import { Badge, Card, Text } from '@/components/ui';
import { organizationCategoryLabel } from '@/features/organizations';
import { useTheme } from '@/theme';
import type { Organization } from '@/types/database';

export function followerText(count: number): string {
  return `${count} ${count === 1 ? 'follower' : 'followers'}`;
}

export function OrganizationCard({ org, managing }: { org: Organization; managing?: boolean }) {
  const { spacing } = useTheme();
  return (
    <Card
      onPress={() => router.push(`/organizations/${org.id}`)}
      accessibilityLabel={`${org.name}, ${organizationCategoryLabel(org.category)}, ${followerText(org.follower_count)}`}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <OrgLogo path={org.logo_path} name={org.name} size={56} />
        <View style={{ flex: 1, gap: spacing.xxs }}>
          <Text variant="bodyStrong" numberOfLines={2}>
            {org.name}
          </Text>
          <Text color="textMuted" variant="caption">
            {organizationCategoryLabel(org.category)} · {followerText(org.follower_count)}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            {org.kind === 'university' ? <Badge label="School" tone="blue" /> : null}
            {managing ? <Badge label="You manage" tone="green" /> : null}
            {org.status === 'suspended' ? <Badge label="Suspended" tone="orange" /> : null}
          </View>
        </View>
      </View>
    </Card>
  );
}
