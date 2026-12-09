import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useState } from 'react';

import { Chip } from '@/components/chip';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  Text,
} from '@/components/ui';
import { YardPhoto } from '@/components/yard/yard-photo';
import {
  OFFER_KIND_LABELS,
  OFFER_STATUS_LABELS,
  STATUS_LABELS,
  formatMoney,
  myActivity,
  myListings,
  priceLine,
  timeLeft,
  useReloadOnFocus,
} from '@/features/yard';
import { useNow } from '@/lib/use-now';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

async function load() {
  const [listings, activity] = await Promise.all([myListings(), myActivity()]);
  return { listings, activity };
}

/** Your listings, and your offers, requests, wins and bids. */
export default function MyYardScreen() {
  const { spacing } = useTheme();
  const now = useNow().getTime();
  const [tab, setTab] = useState<'listings' | 'activity'>('listings');
  const data = useQuery('my-yard', load, 'We couldn’t load your Yard activity.', {
    keepPrevious: true,
  });
  useReloadOnFocus(data.reload);

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Chip
            role="radio"
            label="My listings"
            selected={tab === 'listings'}
            onPress={() => setTab('listings')}
          />
          <Chip
            role="radio"
            label="Offers & bids"
            selected={tab === 'activity'}
            onPress={() => setTab('activity')}
          />
        </View>
      </ScrollView>
      {data.status === 'idle' || data.status === 'loading' ? (
        <LoadingState />
      ) : data.status === 'error' ? (
        <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
      ) : tab === 'listings' ? (
        data.data.listings.length === 0 ? (
          <EmptyState
            icon="storefront-outline"
            title="No listings yet"
            message="List an item or a service for your campus."
            action={{ label: 'New listing', onPress: () => router.push('/yard/new') }}
          />
        ) : (
          <View style={{ gap: spacing.sm }}>
            <Button label="New listing" onPress={() => router.push('/yard/new')} />
            {data.data.listings.map((l) => (
              <Card
                key={l.id}
                onPress={() => router.push(`/yard/${l.id}`)}
                accessibilityLabel={l.title}
              >
                <View style={{ flexDirection: 'row', gap: spacing.md }}>
                  <YardPhoto path={l.photo_paths[0] ?? null} width={64} aspectRatio={1} />
                  <View style={{ flex: 1, gap: spacing.xs }}>
                    <View style={{ flexDirection: 'row', gap: spacing.xs }}>
                      <Badge
                        label={STATUS_LABELS[l.status]}
                        tone={
                          l.status === 'active'
                            ? 'green'
                            : l.status === 'rejected' || l.status === 'removed'
                              ? 'brand'
                              : 'yellow'
                        }
                      />
                      {l.under_review_at ? <Badge label="Under review" tone="yellow" /> : null}
                    </View>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {l.title}
                    </Text>
                    <Text color="textMuted">{priceLine(l)}</Text>
                  </View>
                </View>
              </Card>
            ))}
          </View>
        )
      ) : data.data.activity.length === 0 ? (
        <EmptyState
          icon="swap-horizontal-outline"
          title="No offers or bids"
          message="Requests to buy, trade offers, giveaway requests and bids you make show up here."
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {data.data.activity.map((a) => (
            <Card
              key={`${a.kind}:${a.offer_id ?? a.listing_id}`}
              onPress={() =>
                router.push(
                  a.offer_id && a.offer_status === 'accepted'
                    ? `/yard/offers/${a.offer_id}`
                    : `/yard/${a.listing_id}`,
                )
              }
              accessibilityLabel={a.listing_title}
            >
              <View style={{ flexDirection: 'row', gap: spacing.md }}>
                <YardPhoto path={a.photo_path} width={64} aspectRatio={1} />
                <View style={{ flex: 1, gap: spacing.xs }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {a.listing_title}
                  </Text>
                  {a.kind === 'bid' ? (
                    <Text color={a.is_leading ? 'success' : 'textMuted'}>
                      Your bid {formatMoney(a.amount_cents)} · {a.is_leading ? 'leading' : 'outbid'}
                      {a.auction_ends_at ? ` · ${timeLeft(a.auction_ends_at, now)}` : ''}
                    </Text>
                  ) : (
                    <>
                      <Text color="textMuted">
                        {a.offer_kind ? OFFER_KIND_LABELS[a.offer_kind] : 'Offer'}
                        {a.amount_cents ? ` · ${formatMoney(a.amount_cents)}` : ''}
                      </Text>
                      <Text variant="caption" color="textMuted">
                        {a.offer_status ? OFFER_STATUS_LABELS[a.offer_status] : ''}
                      </Text>
                    </>
                  )}
                </View>
              </View>
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}
