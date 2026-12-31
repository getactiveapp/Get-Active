import { View } from 'react-native';

import { Badge, Card, Text } from '@/components/ui';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import { EXCHANGE_LABELS, priceLine, timeLeft } from '@/features/yard';
import { accentSplash, useTheme } from '@/theme';
import type { YardBrowseRow } from '@/types/database';

import { categoryAccent } from '@/features/events';

import { YardPhoto } from './yard-photo';

const EXCHANGE_TONE = {
  sell: 'brand',
  trade: 'dark',
  service_exchange: 'dark',
  free: 'green',
  auction: 'orange',
} as const;

export function YardListingCard({
  listing,
  onPress,
  now,
}: {
  listing: YardBrowseRow;
  onPress: () => void;
  now: number;
}) {
  const { spacing, scheme } = useTheme();
  const seller = `${listing.seller_name} · ${ACCOUNT_TYPE_LABELS[listing.seller_account_type] ?? 'Member'}`;
  return (
    <Card
      accentColor={accentSplash(categoryAccent(listing.category_name), scheme).solid}
      onPress={onPress}
      accessibilityLabel={`${listing.title}, ${priceLine(listing)}`}
    >
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <YardPhoto
          path={listing.photo_path}
          width={92}
          aspectRatio={1}
          icon={listing.kind === 'service' ? 'construct-outline' : 'pricetag-outline'}
        />
        <View style={{ flex: 1, gap: spacing.xs }}>
          <View style={{ flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' }}>
            <Badge
              label={EXCHANGE_LABELS[listing.exchange_type]}
              tone={EXCHANGE_TONE[listing.exchange_type]}
            />
            <Badge label={listing.category_name} accent={categoryAccent(listing.category_name)} />
          </View>
          <Text variant="bodyStrong" numberOfLines={2}>
            {listing.title}
          </Text>
          <Text variant="bodyStrong" color="primary" numberOfLines={1}>
            {priceLine(listing)}
          </Text>
          {listing.exchange_type === 'auction' && listing.auction_ends_at ? (
            <Text variant="caption" color="textMuted">
              {listing.bid_count} {listing.bid_count === 1 ? 'bid' : 'bids'} ·{' '}
              {timeLeft(listing.auction_ends_at, now)}
            </Text>
          ) : null}
          <Text variant="caption" color="textMuted" numberOfLines={1}>
            {seller}
            {listing.meetup_spot_name ? ` · Meet at ${listing.meetup_spot_name}` : ''}
          </Text>
        </View>
      </View>
    </Card>
  );
}
