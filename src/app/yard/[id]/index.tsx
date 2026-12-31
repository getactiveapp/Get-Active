import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import { LocationMapPreview } from '@/components/maps';
import { MeetupPlanner, type CampusArea } from '@/components/yard/meetup-planner';
import { YardPhoto } from '@/components/yard/yard-photo';
import { categoryAccent, formatEventDay, formatEventTime, useCampus } from '@/features/events';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import {
  CONDITION_LABELS,
  EXCHANGE_LABELS,
  OFFER_KIND_LABELS,
  OFFER_STATUS_LABELS,
  STATUS_LABELS,
  YARD,
  appealListing,
  cancelOffer,
  deleteListing,
  formatMoney,
  getListing,
  listMeetupSpots,
  listingBids,
  listingOffers,
  makeOffer,
  minimumBid,
  parseMoney,
  placeBid,
  priceLine,
  respondToOffer,
  submitListing,
  timeLeft,
  useReloadOnFocus,
  validateAppeal,
  validateOfferText,
  withdrawListing,
  yardErrorMessage,
  type ListingDetail,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import { useNow } from '@/lib/use-now';
import { useQuery } from '@/lib/use-query';
import { useResponsive, useTheme } from '@/theme';
import type { AppRole } from '@/types/database';

function roleLabel(type: string): string {
  return ACCOUNT_TYPE_LABELS[type as AppRole] ?? 'Member';
}

function useAction(reload: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  async function run(key: string, fn: () => Promise<unknown>, success?: string) {
    setBusy(key);
    setError(null);
    setDone(null);
    try {
      await fn();
      if (success) setDone(success);
      reload();
    } catch (e) {
      logger.warn(`Yard action ${key} failed`, e);
      setError(yardErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  return { busy, error, done, run };
}

/** One listing: details, bids, offers or claims, and the seller's tools (spec §34–41). */
export default function YardListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { spacing } = useTheme();
  const { contentWidth } = useResponsive();
  const campus = useCampus();
  const now = useNow(15_000).getTime();
  const listing = useQuery(
    id ? `yard-listing:${id}` : null,
    () => getListing(id ?? ''),
    'We couldn’t load this listing.',
    {
      keepPrevious: true,
    },
  );
  useReloadOnFocus(listing.reload);

  if (listing.status === 'idle' || listing.status === 'loading' || campus.loading)
    return <LoadingState />;
  if (listing.status === 'error') {
    return (
      <ErrorState
        message={listing.message}
        retry={{ label: 'Try again', onPress: listing.reload }}
      />
    );
  }
  if (!listing.data) {
    return (
      <EmptyState
        icon="storefront-outline"
        title="Listing not available"
        message="It may have ended or been removed, or it isn’t shown to your account."
      />
    );
  }
  const l = listing.data;
  const isAuction = l.exchange_type === 'auction';

  return (
    <Screen edges={['left', 'right']} keyboardAware refreshing={false} onRefresh={listing.reload}>
      {l.photo_paths.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {l.photo_paths.map((p, i) => (
              <YardPhoto
                key={p}
                path={p}
                width={
                  l.photo_paths.length === 1
                    ? contentWidth()
                    : Math.min(
                        Math.round(contentWidth() * 0.82),
                        Math.max(380, Math.round(contentWidth() * 0.4)),
                      )
                }
                label={`Photo ${i + 1} of ${l.title}`}
              />
            ))}
          </View>
        </ScrollView>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        <Badge
          label={EXCHANGE_LABELS[l.exchange_type]}
          tone={isAuction ? 'orange' : l.exchange_type === 'free' ? 'green' : 'brand'}
        />
        <Badge label={l.category_name} accent={categoryAccent(l.category_name)} />
        {l.condition ? <Badge label={CONDITION_LABELS[l.condition]} tone="dark" /> : null}
        {l.status !== 'active' ? <Badge label={STATUS_LABELS[l.status]} tone="yellow" /> : null}
        {l.under_review ? <Badge label="Under review" tone="yellow" /> : null}
      </View>
      <Text variant="heading">{l.title}</Text>
      <Text variant="subheading" color="primary">
        {priceLine(l)}
      </Text>
      <Text>{l.description}</Text>
      {l.service_terms ? <Text color="textSecondary">{l.service_terms}</Text> : null}
      <Text variant="caption" color="textMuted">
        Listed by {l.seller.name} · {roleLabel(l.seller.account_type)}
        {l.seller.verified ? ' · Verified' : ''}
      </Text>
      {l.meetup_spot ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Suggested meetup spot (on campus)</Text>
          <LocationMapPreview
            testID="yard-listing-meetup-map"
            point={{ latitude: l.meetup_spot.latitude, longitude: l.meetup_spot.longitude }}
            label={l.meetup_spot.name}
            subtitle={l.meetup_spot.details}
            radiusM={l.meetup_spot.radius_m}
          />
        </View>
      ) : l.meetup_latitude != null && l.meetup_longitude != null ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Suggested meetup spot (on campus)</Text>
          <LocationMapPreview
            testID="yard-listing-meetup-map"
            point={{ latitude: l.meetup_latitude, longitude: l.meetup_longitude }}
            label={l.meetup_place || 'Meetup pin on campus'}
          />
        </View>
      ) : null}
      {isAuction ? <AuctionPanel listing={l} now={now} reload={listing.reload} /> : null}
      {l.viewer.is_seller ? (
        <SellerPanel listing={l} reload={listing.reload} timeZone={campus.timeZone} />
      ) : (
        <BuyerPanel listing={l} reload={listing.reload} timeZone={campus.timeZone} />
      )}
      {l.viewer.can_moderate && !l.viewer.is_seller ? (
        <Button
          label="Open the Yard review queue"
          variant="outline"
          onPress={() => router.push('/yard/review')}
        />
      ) : null}
      <Notice
        tone="brand"
        title="Stay safe"
        message="Meet in a busy public place on campus. Every meetup happens on campus. Pay and hand over items in person. Never send money ahead of time. Get Active doesn’t process payments."
      />
      {!l.viewer.is_seller && l.status !== 'removed' ? (
        <Button
          label="Report this listing"
          variant="ghost"
          onPress={() =>
            router.push({ pathname: '/yard/[id]/report', params: { id: l.id, title: l.title } })
          }
        />
      ) : null}
    </Screen>
  );
}

function AuctionPanel({
  listing: l,
  now,
  reload,
}: {
  listing: ListingDetail;
  now: number;
  reload: () => void;
}) {
  const { spacing } = useTheme();
  const bids = useQuery(
    `yard-bids:${l.id}:${l.bid_count}`,
    () => listingBids(l.id),
    'We couldn’t load the bids.',
  );
  const [amount, setAmount] = useState('');
  const action = useAction(reload);
  const min = minimumBid(l);
  const live =
    l.status === 'active' && l.auction_ends_at && new Date(l.auction_ends_at).getTime() > now;
  const extended =
    l.original_ends_at &&
    l.auction_ends_at &&
    new Date(l.auction_ends_at).getTime() > new Date(l.original_ends_at).getTime();
  const canBid =
    live &&
    !l.viewer.is_seller &&
    l.viewer.can_take_part &&
    !l.viewer.restricted &&
    !l.viewer.barred;

  const [bidError, setBidError] = useState<string | null>(null);
  function bid() {
    const cents = parseMoney(amount || String(min / 100));
    if (cents === null || cents % 100 !== 0) {
      setBidError('Bid in whole dollars.');
      return;
    }
    setBidError(null);
    void action.run(
      'bid',
      async () => {
        await placeBid(l.id, cents);
        setAmount('');
      },
      `Bid placed: ${formatMoney(cents)}.`,
    );
  }

  return (
    <Card style={{ gap: spacing.sm }}>
      <Text variant="label">Auction</Text>
      <Text variant="heading">
        {l.current_bid_cents
          ? formatMoney(l.current_bid_cents)
          : `Opens at ${formatMoney(l.opening_bid_cents ?? 100)}`}
      </Text>
      <Text color="textMuted">
        {l.bid_count} {l.bid_count === 1 ? 'bid' : 'bids'}
        {l.auction_ends_at ? ` · ${timeLeft(l.auction_ends_at, now)}` : ''}
        {extended ? ' · extended after a late bid' : ''}
      </Text>
      {l.auction_reopen_count > 0 && live ? (
        <Notice
          tone="brand"
          title="Back on auction"
          message="The last winner backed out, so bidding started again. Everyone who bid before can bid again."
        />
      ) : null}
      {l.viewer.barred ? (
        <Notice
          tone="error"
          message="You backed out of this auction, so you can’t bid on it again."
        />
      ) : null}
      {l.viewer.is_leading_bidder && live ? (
        <Notice tone="success" message="You’re the highest bidder." />
      ) : null}
      {canBid ? (
        <>
          <Input
            label={`Your bid (at least ${formatMoney(min)}, whole dollars)`}
            value={amount}
            onChangeText={setAmount}
            keyboardType="number-pad"
            placeholder={String(min / 100)}
          />
          <Button
            label={`Bid ${formatMoney(parseMoney(amount || String(min / 100)) ?? min)}`}
            loading={action.busy === 'bid'}
            onPress={bid}
          />
          <Text variant="caption" color="textMuted">
            Bids are binding: the top bidder is asked to meet and pay in person. A bid in the last{' '}
            {YARD.snipeWindowMinutes} minutes extends the auction by {YARD.snipeWindowMinutes}{' '}
            minutes.
          </Text>
        </>
      ) : null}
      {bidError ? <Notice tone="error" message={bidError} /> : null}
      {action.error ? <Notice tone="error" message={action.error} /> : null}
      {action.done ? <Notice tone="success" message={action.done} /> : null}
      {bids.status === 'ready' && bids.data.length ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Bid history</Text>
          {bids.data.slice(0, 10).map((b) => (
            <View
              key={`${b.created_at}:${b.amount_cents}`}
              style={{ flexDirection: 'row', justifyContent: 'space-between' }}
            >
              <Text color={b.is_mine ? 'primary' : 'text'}>
                {b.is_mine ? 'You' : b.bidder_label}
                {b.is_leading ? ' · leading' : ''}
              </Text>
              <Text variant="bodyStrong">{formatMoney(b.amount_cents)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

function BuyerPanel({
  listing: l,
  reload,
  timeZone,
}: {
  listing: ListingDetail;
  reload: () => void;
  timeZone: string;
}) {
  const { spacing } = useTheme();
  const action = useAction(reload);
  const [text, setText] = useState('');
  const [textError, setTextError] = useState<string | null>(null);
  const mine = l.viewer.my_offer;
  const open = mine && (mine.status === 'pending' || mine.status === 'accepted');

  if (l.exchange_type === 'auction' && !(mine && mine.kind === 'auction_win')) return null;
  if (l.viewer.restricted) {
    return (
      <Notice
        tone="error"
        message="Your Yard access is paused, so you can’t make offers right now."
      />
    );
  }
  if (!l.viewer.can_take_part) {
    return <Notice tone="brand" message="Your account can browse The Yard but not make offers." />;
  }

  if (open && mine) {
    return (
      <Card style={{ gap: spacing.sm }}>
        <Text variant="label">{OFFER_KIND_LABELS[mine.kind]}</Text>
        <Text variant="bodyStrong">{OFFER_STATUS_LABELS[mine.status]}</Text>
        {mine.offer_text ? <Text color="textMuted">“{mine.offer_text}”</Text> : null}
        {mine.status === 'accepted' && mine.meetup_at ? (
          <Text>
            Meetup {formatEventDay(new Date(mine.meetup_at), timeZone)} at{' '}
            {formatEventTime(new Date(mine.meetup_at), timeZone)}
          </Text>
        ) : null}
        {mine.status === 'accepted' || mine.kind === 'auction_win' ? (
          <Button label="View meetup plan" onPress={() => router.push(`/yard/offers/${mine.id}`)} />
        ) : null}
        <Button
          label={mine.kind === 'auction_win' ? 'Back out of this win' : 'Withdraw'}
          variant="outline"
          loading={action.busy === 'cancel'}
          onPress={() =>
            Alert.alert('Withdraw?', 'The seller will be told you’re no longer interested.', [
              { text: 'Keep it', style: 'cancel' },
              {
                text: 'Withdraw',
                style: 'destructive',
                onPress: () => void action.run('cancel', () => cancelOffer(mine.id)),
              },
            ])
          }
        />
        {action.error ? <Notice tone="error" message={action.error} /> : null}
      </Card>
    );
  }
  if (l.status !== 'active') {
    return (
      <Notice
        tone="brand"
        message={
          l.status === 'reserved'
            ? 'Reserved: the seller accepted another offer.'
            : 'This listing isn’t taking offers.'
        }
      />
    );
  }
  const isTrade = l.exchange_type === 'trade' || l.exchange_type === 'service_exchange';
  const label =
    l.exchange_type === 'sell'
      ? `Request to buy for ${formatMoney(l.price_cents ?? 0)}`
      : l.exchange_type === 'free'
        ? 'Ask for it'
        : 'Send trade offer';

  function send() {
    if (isTrade) {
      const invalid = validateOfferText(text);
      setTextError(invalid);
      if (invalid) return;
    }
    void action.run(
      'offer',
      () => makeOffer(l.id, isTrade ? text : undefined),
      'Sent. The seller will accept with a meetup spot and time, or decline.',
    );
  }

  return (
    <Card style={{ gap: spacing.sm }}>
      {isTrade ? (
        <Input
          label={
            l.trade_preference
              ? `They’d like: ${l.trade_preference}. What do you offer?`
              : 'What do you offer?'
          }
          value={text}
          onChangeText={setText}
          maxLength={YARD.offerTextMax}
          placeholder="One line, e.g. a logo for your barber page"
          error={textError ?? undefined}
          hint="No contact details. The seller replies by accepting with a meetup pin on campus and a time."
        />
      ) : (
        <Text color="textMuted">
          {l.exchange_type === 'free'
            ? 'The seller chooses who gets it from everyone who asks.'
            : 'Price is the listed price. You pay in person at the meetup.'}
        </Text>
      )}
      <Button label={label} loading={action.busy === 'offer'} onPress={send} />
      {action.error ? <Notice tone="error" message={action.error} /> : null}
      {action.done ? <Notice tone="success" message={action.done} /> : null}
    </Card>
  );
}

function SellerPanel({
  listing: l,
  reload,
  timeZone,
}: {
  listing: ListingDetail;
  reload: () => void;
  timeZone: string;
}) {
  const { spacing } = useTheme();
  const campus = useCampus();
  const campusArea: CampusArea | null =
    campus.university?.latitude != null && campus.university.longitude != null
      ? {
          latitude: campus.university.latitude,
          longitude: campus.university.longitude,
          name: campus.university.short_name ?? campus.university.name,
          boundaryM: campus.university.yard_boundary_m,
        }
      : null;
  const action = useAction(reload);
  const [appeal, setAppeal] = useState('');
  const [appealError, setAppealError] = useState<string | null>(null);
  const showOffers = ['active', 'reserved', 'completed', 'ended'].includes(l.status);
  const offers = useQuery(
    showOffers ? `yard-offers:${l.id}:${l.status}:${l.pending_offers}` : null,
    () => listingOffers(l.id),
    'We couldn’t load offers.',
  );
  const spots = useQuery(
    'yard-spots',
    () => listMeetupSpots(),
    'We couldn’t load the meetup spots.',
  );
  const [accepting, setAccepting] = useState<string | null>(null);
  const reloadAll = () => {
    reload();
    offers.reload();
  };
  const offerAction = useAction(reloadAll);

  const confirmDelete = () =>
    Alert.alert('Delete this listing?', 'It and its photos are deleted for good.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void action.run('delete', async () => {
            await deleteListing(l);
            router.replace('/yard/mine');
          }),
      },
    ]);

  return (
    <View style={{ gap: spacing.sm }}>
      {l.status === 'draft' ? (
        <Notice
          tone="brand"
          message="Draft: only you can see it. Submit it to run the checks and go live."
        />
      ) : null}
      {l.status === 'screening' ? (
        <Notice
          tone="brand"
          message="The automated check didn’t finish. Run it again to publish."
        />
      ) : null}
      {l.status === 'pending_review' ? (
        <Notice
          tone="brand"
          message={
            l.appealed
              ? 'Your appeal is with a University Admin. We’ll let you know.'
              : 'A University Admin is reviewing this listing before it goes live.'
          }
        />
      ) : null}
      {l.status === 'removed' ? (
        <Notice
          tone="error"
          title="Removed by a University Admin"
          message={l.moderation_note ?? 'It broke The Yard rules.'}
        />
      ) : null}
      {l.status === 'rejected' ? (
        <Card style={{ gap: spacing.sm }}>
          <Notice
            tone="error"
            title="Not published"
            message={l.rejection_reason ?? 'This listing doesn’t meet The Yard rules.'}
          />
          {!l.appealed ? (
            <>
              <Input
                label="Think we got it wrong? Ask for a human review"
                value={appeal}
                onChangeText={setAppeal}
                multiline
                maxLength={YARD.appealMax}
                style={{ minHeight: 80, textAlignVertical: 'top' }}
                error={appealError ?? undefined}
              />
              <Button
                label="Send appeal"
                variant="outline"
                loading={action.busy === 'appeal'}
                onPress={() => {
                  const invalid = validateAppeal(appeal);
                  setAppealError(invalid);
                  if (!invalid)
                    void action.run(
                      'appeal',
                      () => appealListing(l.id, appeal),
                      'Sent to a University Admin.',
                    );
                }}
              />
            </>
          ) : (
            <Text color="textMuted">
              You already appealed this listing. Edit it to fix the problem and submit again.
            </Text>
          )}
        </Card>
      ) : null}
      {l.under_review && l.status === 'active' ? (
        <Notice tone="brand" message="Hidden while a University Admin looks at reports about it." />
      ) : null}
      {l.status === 'draft' || l.status === 'screening' ? (
        <Button
          label="Submit listing"
          loading={action.busy === 'submit'}
          onPress={() => void action.run('submit', () => submitListing(l.id))}
        />
      ) : null}
      {['draft', 'screening', 'pending_review', 'rejected', 'active'].includes(l.status) &&
      l.bid_count === 0 ? (
        <Button
          label="Edit listing"
          variant="outline"
          onPress={() => router.push(`/yard/${l.id}/edit`)}
        />
      ) : null}
      {l.status === 'active' || l.status === 'reserved' ? (
        <Button
          label="Withdraw listing"
          variant="ghost"
          loading={action.busy === 'withdraw'}
          onPress={() =>
            Alert.alert(
              'Withdraw this listing?',
              'It comes off The Yard. Open offers are declined.',
              [
                { text: 'Keep it', style: 'cancel' },
                {
                  text: 'Withdraw',
                  style: 'destructive',
                  onPress: () => void action.run('withdraw', () => withdrawListing(l.id)),
                },
              ],
            )
          }
        />
      ) : null}
      {['draft', 'screening', 'rejected', 'withdrawn', 'ended', 'completed'].includes(l.status) ? (
        <Button
          label="Delete listing"
          variant="danger"
          loading={action.busy === 'delete'}
          onPress={confirmDelete}
        />
      ) : null}
      {action.error ? <Notice tone="error" message={action.error} /> : null}
      {action.done ? <Notice tone="success" message={action.done} /> : null}

      {showOffers ? (
        <View style={{ gap: spacing.sm }}>
          <Text variant="subheading">
            {l.exchange_type === 'free'
              ? 'Requests'
              : l.exchange_type === 'auction'
                ? 'Winner'
                : 'Offers'}
          </Text>
          {offers.status === 'error' ? <Notice tone="error" message={offers.message} /> : null}
          {offers.status === 'ready' && offers.data.length === 0 ? (
            <Text color="textMuted">
              {l.exchange_type === 'auction'
                ? 'The top bidder gets a meetup request when the auction ends.'
                : 'No offers yet.'}
            </Text>
          ) : null}
          {offerAction.error ? <Notice tone="error" message={offerAction.error} /> : null}
          {offers.status === 'ready'
            ? offers.data.map((o) => (
                <Card key={o.id} style={{ gap: spacing.xs }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      gap: spacing.sm,
                    }}
                  >
                    <Text variant="bodyStrong" style={{ flex: 1 }}>
                      {o.buyer_name} · {roleLabel(o.buyer_account_type)}
                    </Text>
                    <Badge label={OFFER_KIND_LABELS[o.kind]} tone="neutral" />
                  </View>
                  {o.offer_text ? <Text>“{o.offer_text}”</Text> : null}
                  {o.amount_cents ? (
                    <Text color="textMuted">{formatMoney(o.amount_cents)}</Text>
                  ) : null}
                  <Text variant="caption" color="textMuted">
                    {OFFER_STATUS_LABELS[o.status]}
                    {o.meetup_at
                      ? ` · ${formatEventDay(new Date(o.meetup_at), timeZone)} ${formatEventTime(new Date(o.meetup_at), timeZone)}`
                      : ''}
                    {o.meetup_spot_name ? ` · ${o.meetup_spot_name}` : ''}
                  </Text>
                  {o.status === 'pending' && accepting === o.id ? (
                    <MeetupPlanner
                      campus={campusArea}
                      spots={spots.status === 'ready' ? spots.data : []}
                      defaultSpotId={l.meetup_spot?.id ?? null}
                      timeZone={timeZone}
                      busy={offerAction.busy === `accept:${o.id}`}
                      onCancel={() => setAccepting(null)}
                      onConfirm={(plan) =>
                        void offerAction.run(`accept:${o.id}`, async () => {
                          await respondToOffer(o.id, true, plan);
                          setAccepting(null);
                        })
                      }
                    />
                  ) : o.status === 'pending' ? (
                    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                      <Button
                        label="Accept"
                        size="md"
                        fullWidth={false}
                        onPress={() => setAccepting(o.id)}
                      />
                      <Button
                        label="Decline"
                        variant="outline"
                        size="md"
                        fullWidth={false}
                        loading={offerAction.busy === `decline:${o.id}`}
                        onPress={() =>
                          void offerAction.run(`decline:${o.id}`, () => respondToOffer(o.id, false))
                        }
                      />
                    </View>
                  ) : o.status === 'accepted' ? (
                    <Button
                      label="Meetup plan"
                      size="md"
                      fullWidth={false}
                      onPress={() => router.push(`/yard/offers/${o.id}`)}
                    />
                  ) : null}
                </Card>
              ))
            : null}
        </View>
      ) : null}
    </View>
  );
}
