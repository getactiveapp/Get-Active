import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { LocationMapPreview } from '@/components/maps';
import { YardPhoto } from '@/components/yard/yard-photo';
import { currentFix, formatDistance, requestLocationAccess } from '@/features/attendance';
import { formatEventDay, formatEventTime, useCampus } from '@/features/events';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import {
  OFFER_KIND_LABELS,
  OFFER_STATUS_LABELS,
  arrivalMessage,
  arrivalWindow,
  arriveAtSpot,
  cancelOffer,
  completeOffer,
  formatMoney,
  getOffer,
  useReloadOnFocus,
  yardErrorMessage,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import { useNow } from '@/lib/use-now';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AppRole } from '@/types/database';

/**
 * The meetup plan for an accepted offer, claim or auction win: the meetup pin, the time, and
 * "I'm at the spot" (a geofence check like I'm Here; only the arrival time is kept).
 */
export default function YardOfferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { spacing } = useTheme();
  const campus = useCampus();
  const now = useNow().getTime();
  const offer = useQuery(
    id ? `yard-offer:${id}` : null,
    () => getOffer(id ?? ''),
    'We couldn’t load this meetup.',
    {
      keepPrevious: true,
    },
  );
  useReloadOnFocus(offer.reload);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{
    tone: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  if (offer.status === 'idle' || offer.status === 'loading' || campus.loading)
    return <LoadingState />;
  if (offer.status === 'error') {
    return (
      <ErrorState message={offer.message} retry={{ label: 'Try again', onPress: offer.reload }} />
    );
  }
  if (!offer.data) {
    return (
      <EmptyState
        icon="swap-horizontal-outline"
        title="Offer not available"
        message="Only the buyer and the seller can see an offer."
      />
    );
  }
  const o = offer.data;
  // An Owner who isn't the buyer or seller can view the meetup (Owners can see everything)
  // but can't check in, complete or cancel it.
  const ownerViewer = o.viewer_role === 'owner';
  const tz = campus.timeZone;
  const window = o.meetup_at ? arrivalWindow(o.meetup_at, now) : null;
  const iArrived = o.is_seller ? o.seller_arrived_at : o.buyer_arrived_at;
  const theyArrived = o.is_seller ? o.buyer_arrived_at : o.seller_arrived_at;

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setResult(null);
    try {
      await fn();
      offer.reload();
    } catch (e) {
      logger.warn(`Yard offer ${key} failed`, e);
      setResult({ tone: 'error', message: yardErrorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  const arrive = () =>
    run('arrive', async () => {
      const access = await requestLocationAccess();
      if (access !== 'granted') {
        setResult({
          tone: 'error',
          message:
            access === 'services_off'
              ? 'Turn on Location Services to check in at the spot.'
              : 'Allow location access for Get Active to check in at the spot.',
        });
        return;
      }
      const fix = await currentFix();
      const r = await arriveAtSpot(o.id, fix);
      setResult(arrivalMessage(r));
    });

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={offer.reload}>
      <Card
        onPress={() => router.push(`/yard/${o.listing.id}`)}
        accessibilityLabel={`Open ${o.listing.title}`}
      >
        <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
          <YardPhoto
            path={o.listing.removed ? null : o.listing.photo_path}
            width={64}
            aspectRatio={1}
          />
          <View style={{ flex: 1, gap: spacing.xs }}>
            <Text variant="bodyStrong">{o.listing.title}</Text>
            <Text color="textMuted">
              {OFFER_KIND_LABELS[o.kind]}
              {o.amount_cents ? ` · ${formatMoney(o.amount_cents)}` : ''}
            </Text>
          </View>
        </View>
      </Card>
      <View style={{ flexDirection: 'row', gap: spacing.xs }}>
        <Badge
          label={OFFER_STATUS_LABELS[o.status]}
          tone={o.status === 'accepted' ? 'green' : 'neutral'}
        />
      </View>
      <Text>
        {o.is_seller ? 'Buyer' : 'Seller'}: {o.other.name} ·{' '}
        {ACCOUNT_TYPE_LABELS[o.other.account_type as AppRole] ?? 'Member'}
      </Text>
      {o.offer_text ? <Text color="textMuted">Offer: “{o.offer_text}”</Text> : null}
      {o.status === 'pending' && o.kind === 'auction_win' ? (
        <Notice
          tone="brand"
          message={
            o.is_seller
              ? 'You won’t be paid through the app. Accept on the listing to drop a meetup pin on campus and set a time.'
              : 'You won! The seller will set a meetup place on campus and a time. Pay the winning bid in person.'
          }
        />
      ) : null}
      {o.status === 'accepted' && o.meetup_at ? (
        <Card style={{ gap: spacing.sm }}>
          <Text variant="label">Meetup</Text>
          <Text variant="subheading">
            {formatEventDay(new Date(o.meetup_at), tz)} ·{' '}
            {formatEventTime(new Date(o.meetup_at), tz)}
          </Text>
          {o.meetup_spot ? (
            <>
              <LocationMapPreview
                testID="yard-offer-meetup-map"
                point={{ latitude: o.meetup_spot.latitude, longitude: o.meetup_spot.longitude }}
                label={o.meetup_spot.name}
                subtitle={o.meetup_spot.details}
                radiusM={o.meetup_spot.radius_m}
                height={180}
              />
              <Text variant="caption" color="textSecondary" testID="yard-offer-meetup-private">
                {ownerViewer
                  ? 'Private: only the buyer and the seller can see this meetup spot.'
                  : `Private: only you and the ${o.is_seller ? 'buyer' : 'seller'} can see this meetup spot.`}
              </Text>
              <Text variant="caption" color="textMuted">
                Meetups happen on campus only. Check in when you’re on campus and within{' '}
                {formatDistance(o.meetup_spot.radius_m)} of the pin. Your location is checked once
                and isn’t stored; only the arrival time is.
              </Text>
            </>
          ) : (
            <Text color="textMuted">
              No meetup pin was set. Meet somewhere busy and public on campus.
            </Text>
          )}
          <Text>
            You:{' '}
            {iArrived
              ? `at the meetup place (${formatEventTime(new Date(iArrived), tz)})`
              : 'not checked in'}
          </Text>
          <Text>
            {o.other.name}:{' '}
            {theyArrived
              ? `at the meetup place (${formatEventTime(new Date(theyArrived), tz)})`
              : 'not checked in'}
          </Text>
          {o.meetup_spot && !iArrived && window === 'open' && !ownerViewer ? (
            <Button
              label="I’m at the meetup spot"
              loading={busy === 'arrive'}
              onPress={() => void arrive()}
            />
          ) : null}
          {o.meetup_spot && !iArrived && window === 'early' ? (
            <Text variant="caption" color="textMuted">
              Check-in opens at{' '}
              {formatEventTime(new Date(new Date(o.meetup_at).getTime() - 30 * 60 * 1000), tz)} (30
              minutes before the meetup).
            </Text>
          ) : null}
          {window === 'over' ? (
            <Text variant="caption" color="textMuted">
              The check-in window has closed.
            </Text>
          ) : null}
        </Card>
      ) : null}
      {result ? (
        <Notice tone={result.tone === 'info' ? 'brand' : result.tone} message={result.message} />
      ) : null}
      {o.status === 'accepted' && o.is_seller && !ownerViewer ? (
        <Button
          label="Mark exchange done"
          variant={Boolean(iArrived) || !o.meetup_spot || window === 'over' ? 'primary' : 'outline'}
          loading={busy === 'complete'}
          onPress={() =>
            Alert.alert('Exchange done?', 'This closes the listing as completed.', [
              { text: 'Not yet', style: 'cancel' },
              {
                text: 'Done',
                onPress: () => void run('complete', async () => void (await completeOffer(o.id))),
              },
            ])
          }
        />
      ) : null}
      {!ownerViewer && (o.status === 'accepted' || (o.status === 'pending' && !o.is_seller)) ? (
        <Button
          label={o.is_seller ? 'Cancel this exchange' : 'Withdraw'}
          variant="outline"
          loading={busy === 'cancel'}
          onPress={() =>
            Alert.alert(
              'Cancel?',
              o.kind === 'auction_win' && !o.is_seller
                ? 'The auction goes back up for the other bidders, and you can’t bid on it again.'
                : 'The other person is told it’s off.',
              [
                { text: 'Keep it', style: 'cancel' },
                {
                  text: 'Cancel it',
                  style: 'destructive',
                  onPress: () => void run('cancel', async () => void (await cancelOffer(o.id))),
                },
              ],
            )
          }
        />
      ) : null}
      <Notice
        tone="brand"
        title="No payments in the app"
        message="Pay and hand over the item or service in person. Never send money ahead of time. If something feels wrong, leave and report the listing."
      />
    </Screen>
  );
}
