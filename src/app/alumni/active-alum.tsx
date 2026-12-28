import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';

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
import {
  ACTIVE_ALUM_BENEFITS,
  fetchActiveAlumPrice,
  fetchMyMemberships,
  formatMembershipDate,
  formatPrice,
  hasPaidHistory,
  isAlumniAccount,
  membershipSourceLabel,
  membershipView,
  openActiveAlumCheckout,
  openMembershipPortal,
} from '@/features/alumni';
import { useCampus } from '@/features/events';
import { useMyProfile } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const CONFIRM_TRIES = 10;
const CONFIRM_EVERY_MS = 3000;

/**
 * Spec §14 Active Alum (enhanced paid alumni account), §52 Stripe subscriptions and "Premium access
 * must be determined by verified backend subscription state". Shows the member's real membership
 * (from alumni_memberships, written by Stripe's signed webhook or a University Admin) and opens
 * Stripe Checkout / the Customer Portal in the browser. Nothing here decides Active Alum.
 */
export default function ActiveAlumScreen() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const campus = useCampus();
  const perms = usePermissions().permissions;
  const params = useLocalSearchParams<{ billing?: string }>();
  const me = profile.status === 'ready' ? profile.profile : null;
  const alumni = Boolean(me && isAlumniAccount(me.account_type));
  const memberships = useQuery(
    me && alumni ? 'my-memberships:' + me.id + ':' + me.account_type : null,
    () => fetchMyMemberships(me?.id ?? ''),
    'We couldn’t load your membership.',
    { keepPrevious: true },
  );
  const view = memberships.status === 'ready' ? membershipView(memberships.data) : null;
  const wantsPrice = view !== null && (view.kind === 'none' || view.kind === 'ended');
  const price = useQuery(
    wantsPrice ? 'active-alum-price' : null,
    fetchActiveAlumPrice,
    'We couldn’t load the Active Alum price.',
  );
  const [busy, setBusy] = useState<'checkout' | 'portal' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [triesLeft, setTriesLeft] = useState(
    params.billing === 'checkout-success' ? CONFIRM_TRIES : 0,
  );
  const [seenBilling, setSeenBilling] = useState(params.billing);
  if (params.billing !== seenBilling) {
    setSeenBilling(params.billing);
    if (params.billing === 'checkout-success') setTriesLeft(CONFIRM_TRIES);
  }

  // Coming back from the browser: re-read the backend state.
  const reloadMemberships = memberships.reload;
  const reloadProfile = profile.reload;
  const reloadAll = useCallback(() => {
    reloadMemberships();
    reloadProfile();
  }, [reloadMemberships, reloadProfile]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') reloadAll();
    });
    return () => sub.remove();
  }, [reloadAll]);

  // After a successful checkout the webhook can take a few seconds: check again for up to 30 s.
  const paid = view?.kind === 'active' || view?.kind === 'canceling';
  const confirming = triesLeft > 0 && !paid;
  useEffect(() => {
    if (!confirming) return;
    const timer = setInterval(() => {
      reloadAll();
      setTriesLeft((n) => Math.max(0, n - 1));
    }, CONFIRM_EVERY_MS);
    return () => clearInterval(timer);
  }, [confirming, reloadAll]);

  if (profile.status === 'idle' || profile.status === 'loading' || campus.loading) {
    return <LoadingState />;
  }
  if (!me || !alumni) {
    return (
      <Screen edges={['left', 'right']}>
        <EmptyState
          icon="school-outline"
          title="For alumni"
          message="Active Alum is the enhanced alumni account."
        />
      </Screen>
    );
  }
  const day = (iso: string | null) => (iso ? formatMembershipDate(iso, campus.timeZone) : null);
  const isActive = me.account_type === 'active_alum';
  const verified = me.verification_status === 'verified';

  const run = (kind: 'checkout' | 'portal') => {
    setBusy(kind);
    setActionError(null);
    (kind === 'checkout' ? openActiveAlumCheckout() : openMembershipPortal())
      .catch((e: unknown) => {
        logger.error('Active Alum billing failed', e);
        setActionError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      })
      .finally(() => setBusy(null));
  };

  const manageButton = (
    <Button
      label="Manage membership"
      variant="outline"
      loading={busy === 'portal'}
      disabled={busy !== null}
      accessibilityHint="Opens Stripe in your browser to cancel, update your card or see receipts"
      onPress={() => run('portal')}
    />
  );

  let status: ReactNode = null;
  if (memberships.status === 'loading' || memberships.status === 'idle') {
    status = <Text color="textMuted">Checking your membership…</Text>;
  } else if (memberships.status === 'error') {
    status = (
      <ErrorState
        message={memberships.message}
        retry={{ label: 'Try again', onPress: memberships.reload }}
      />
    );
  } else if (view) {
    switch (view.kind) {
      case 'complimentary':
        status = (
          <>
            <Text>{membershipSourceLabel(view.membership.source)}</Text>
            <Text color="textMuted">
              Since {day(view.membership.starts_at)}
              {view.membership.ends_at
                ? ' · until ' + day(view.membership.ends_at)
                : ' · no end date'}
            </Text>
          </>
        );
        break;
      case 'active':
        status = (
          <>
            <Text>Paid membership · renews automatically</Text>
            <Text color="textMuted">
              Since {day(view.membership.starts_at)}
              {view.renewsOn ? ' · next payment ' + day(view.renewsOn) : ''}
            </Text>
          </>
        );
        break;
      case 'canceling':
        status = (
          <>
            <Text>Canceled · won’t renew</Text>
            <Text color="textMuted">
              {view.endsOn
                ? 'Active Alum stays on until ' + day(view.endsOn) + '.'
                : 'Active Alum stays on until the end of this billing period.'}
            </Text>
          </>
        );
        break;
      case 'past_due':
        status = <Text>Payment didn’t go through</Text>;
        break;
      case 'ended':
        status = (
          <Text color="textMuted">
            Your Active Alum membership ended
            {view.endedOn ? ' on ' + day(view.endedOn) : ''}. You can join again any time.
          </Text>
        );
        break;
      default:
        status = (
          <Text color="textMuted">
            Active Alum is the enhanced alumni account. It adds creator tools to your free Alumni
            account.
          </Text>
        );
    }
  }

  const priceCard =
    price.status === 'ready' ? (
      <View style={{ gap: spacing.xs }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text variant="heading">{formatPrice(price.data)}</Text>
          {price.data.test_mode ? <Badge label="Test mode" tone="yellow" /> : null}
        </View>
        <Text color="textMuted">
          Cancel any time. It stays on until the end of the period you paid for.
        </Text>
        {price.data.test_mode ? (
          <Text color="textMuted">
            Test mode: no real charges. Pay with the test card 4242 4242 4242 4242.
          </Text>
        ) : null}
      </View>
    ) : price.status === 'error' ? (
      <ErrorState message={price.message} retry={{ label: 'Try again', onPress: price.reload }} />
    ) : (
      <Text color="textMuted">Loading the price…</Text>
    );

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={reloadAll}>
      {confirming ? (
        <Notice
          tone="brand"
          title="Confirming your payment…"
          message="Stripe is letting us know. This usually takes a few seconds."
        />
      ) : null}
      {params.billing === 'checkout-canceled' && !paid ? (
        <Notice message="Checkout canceled. You weren’t charged." />
      ) : null}
      {actionError ? <Notice tone="error" message={actionError} /> : null}

      <Card>
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text variant="heading">{isActive ? 'You’re an Active Alum' : 'Active Alum'}</Text>
            {isActive ? <Badge label="Active" tone="green" /> : null}
            {view?.kind === 'canceling' ? <Badge label="Ends soon" tone="orange" /> : null}
            {view?.kind === 'past_due' ? <Badge label="Past due" tone="brand" /> : null}
          </View>
          {status}
        </View>
      </Card>

      {view?.kind === 'past_due' ? (
        <>
          <Notice
            tone="error"
            title="Update your payment method"
            message="Your last Active Alum payment didn’t go through, so your account is a regular Alumni account for now. Update your card in Manage membership and Active Alum turns back on when the payment goes through."
          />
          {manageButton}
        </>
      ) : null}

      {view?.kind === 'active' || view?.kind === 'canceling' ? manageButton : null}

      <Text variant="subheading">{isActive ? 'What you can do' : 'What Active Alum adds'}</Text>
      <Card>
        <View style={{ gap: spacing.xs }}>
          {ACTIVE_ALUM_BENEFITS.map((b) => (
            <Text key={b}>• {b}</Text>
          ))}
        </View>
      </Card>

      {isActive ? (
        <>
          {perms.has('posts.create') ? (
            <Button
              label="Post an update"
              variant="outline"
              onPress={() => router.push('/posts/new')}
            />
          ) : null}
          {perms.has('events.create') ? (
            <Button
              label="Host an event"
              variant="outline"
              onPress={() => router.push('/events/new')}
            />
          ) : null}
          {perms.has('analytics.view_own_events') ? (
            <Button
              label="Event analytics"
              variant="outline"
              onPress={() => router.push('/analytics')}
            />
          ) : null}
          <Notice message="If your membership ends, your account goes back to a free Alumni account. Your events and posts stay up." />
        </>
      ) : null}

      {wantsPrice ? (
        verified ? (
          <>
            <Card>{priceCard}</Card>
            <Button
              label="Become an Active Alum"
              loading={busy === 'checkout'}
              disabled={busy !== null || price.status !== 'ready'}
              accessibilityHint="Opens Stripe’s secure checkout in your browser"
              onPress={() => run('checkout')}
            />
            <Text color="textMuted">
              Opens Stripe’s secure checkout in your browser. Get Active never sees your card
              details.
            </Text>
            {memberships.status === 'ready' && hasPaidHistory(memberships.data) ? (
              <Button
                label="Receipts and billing history"
                variant="ghost"
                disabled={busy !== null}
                onPress={() => run('portal')}
              />
            ) : null}
          </>
        ) : (
          <Notice
            tone="brand"
            message="Your University Admin has to verify your alumni account before you can become an Active Alum."
          />
        )
      ) : null}
    </Screen>
  );
}
