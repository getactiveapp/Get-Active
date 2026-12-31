import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  ACTIVE_MEMBER_BENEFITS,
  EMPTY_APPLICATION,
  activeMemberView,
  applicationInsert,
  fetchActiveMemberPrice,
  fetchMyActiveMemberStatus,
  formatMembershipDate,
  formatPrice,
  openActiveMemberCheckout,
  openActiveMemberPortal,
  validateApplication,
  type ApplicationForm,
  type ApplicationFormErrors,
} from '@/features/active-member';
import { authErrorMessage } from '@/features/auth';
import {
  fetchPlaySubscriptionProduct,
  isAndroidPlayBilling,
  openPlaySubscriptionManagement,
  purchasePlaySubscription,
  restorePlayPurchases,
} from '@/features/play-billing';
import { useCampus } from '@/features/events';
import { useMyProfile } from '@/features/profile';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { ActiveMemberApplication, Profile } from '@/types/database';

const STATUS_TONE = {
  pending: 'yellow',
  approved: 'green',
  rejected: 'orange',
  withdrawn: 'neutral',
} as const;

const CONFIRM_TRIES = 10;
const CONFIRM_EVERY_MS = 3000;

async function loadMyApplications(userId: string): Promise<ActiveMemberApplication[]> {
  if (!supabase) throw new Error('Backend not configured');
  const { data, error } = await supabase
    .from('active_member_applications')
    .select('*')
    .eq('applicant_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

function ApplicationCard({ app }: { app: ActiveMemberApplication }) {
  const { spacing } = useTheme();
  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="bodyStrong">{app.organization_name}</Text>
        <Badge
          label={app.status[0]?.toUpperCase() + app.status.slice(1)}
          tone={STATUS_TONE[app.status]}
        />
        <Text color="textMuted">
          {app.applicant_role_title} · {app.organization_category}
        </Text>
        {app.review_notes ? <Text>Reviewer note: {app.review_notes}</Text> : null}
      </View>
    </Card>
  );
}

function ApplyForm({ profile, onSubmitted }: { profile: Profile; onSubmitted: () => void }) {
  const [form, setForm] = useState<ApplicationForm>(EMPTY_APPLICATION);
  const [errors, setErrors] = useState<ApplicationFormErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof ApplicationForm) => (value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  async function submit() {
    const found = validateApplication(form);
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0 || !supabase || !profile.university_id) return;
    setBusy(true);
    const { error: insertError } = await supabase
      .from('active_member_applications')
      .insert(applicationInsert(form, profile.id, profile.university_id));
    setBusy(false);
    if (insertError) {
      logger.warn('Active Member application failed', insertError);
      setError(
        insertError.code === '23505'
          ? 'You already have an application in review.'
          : authErrorMessage(insertError),
      );
      return;
    }
    onSubmitted();
  }

  return (
    <>
      <Input
        label="Organization or brand"
        value={form.organizationName}
        onChangeText={set('organizationName')}
        error={errors.organizationName}
      />
      <Input
        label="Category"
        value={form.organizationCategory}
        onChangeText={set('organizationCategory')}
        hint="e.g. Student organization, Greek life, Promoter, Vendor, Content creator"
        error={errors.organizationCategory}
      />
      <Input
        label="Your role"
        value={form.roleTitle}
        onChangeText={set('roleTitle')}
        error={errors.roleTitle}
      />
      <Input
        label="What you do on campus"
        value={form.description}
        onChangeText={set('description')}
        multiline
        maxLength={2000}
        error={errors.description}
      />
      <Input
        label="Contact email (optional)"
        value={form.contactEmail}
        onChangeText={set('contactEmail')}
        autoCapitalize="none"
        keyboardType="email-address"
        error={errors.contactEmail}
      />
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Submit application" loading={busy} onPress={() => void submit()} />
    </>
  );
}

/**
 * Spec §12: Active Members must apply and be approved before enhanced permissions activate.
 * Paid Active Member (Jalen, 2026-12-14): after approval, approved students subscribe ($4.99 /
 * month) through Stripe Checkout in the browser. The creator tools need approval AND an active
 * subscription, decided by the database; this screen only shows that state.
 */
export default function ActiveMemberScreen() {
  const { spacing } = useTheme();
  const profile = useMyProfile();
  const campus = useCampus();
  const perms = usePermissions().permissions;
  const params = useLocalSearchParams<{ billing?: string }>();
  const usePlay = isAndroidPlayBilling();
  const userId = profile.status === 'ready' ? profile.profile.id : null;
  const approvedAccount =
    profile.status === 'ready' && profile.profile.account_type === 'active_member';
  const apps = useQuery(
    userId ? `applications:${userId}` : null,
    () => loadMyApplications(userId ?? ''),
    'We couldn’t load your applications. Try again.',
  );
  const status = useQuery(
    userId && approvedAccount ? `active-member-status:${userId}` : null,
    fetchMyActiveMemberStatus,
    'We couldn’t load your Active Member subscription.',
    { keepPrevious: true },
  );
  const view = status.status === 'ready' ? activeMemberView(status.data.memberships) : null;
  const wantsPrice = view !== null && (view.kind === 'unpaid' || view.kind === 'ended');
  const price = useQuery(
    wantsPrice && !usePlay ? 'active-member-price' : null,
    fetchActiveMemberPrice,
    'We couldn’t load the Active Member price.',
  );
  const playOffer = useQuery(
    wantsPrice && usePlay ? 'active-member-play-offer' : null,
    () => fetchPlaySubscriptionProduct('active_member'),
    'We couldn’t load the Google Play subscription right now.',
  );
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'checkout' | 'portal' | 'restore' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [playNotice, setPlayNotice] = useState<{
    tone?: 'brand';
    title?: string;
    message: string;
  } | null>(null);
  const [triesLeft, setTriesLeft] = useState(
    !usePlay && params.billing === 'checkout-success' ? CONFIRM_TRIES : 0,
  );
  const [seenBilling, setSeenBilling] = useState(params.billing);
  if (params.billing !== seenBilling) {
    setSeenBilling(params.billing);
    if (!usePlay && params.billing === 'checkout-success') setTriesLeft(CONFIRM_TRIES);
  }

  const reloadStatus = status.reload;
  const reloadProfile = profile.reload;
  const reloadAll = useCallback(() => {
    reloadStatus();
    reloadProfile();
  }, [reloadStatus, reloadProfile]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') reloadAll();
    });
    return () => sub.remove();
  }, [reloadAll]);

  const paid = view?.kind === 'active' || view?.kind === 'canceling';
  const confirming = !usePlay && approvedAccount && triesLeft > 0 && !paid;
  useEffect(() => {
    if (!confirming) return;
    const timer = setInterval(() => {
      reloadAll();
      setTriesLeft((n) => Math.max(0, n - 1));
    }, CONFIRM_EVERY_MS);
    return () => clearInterval(timer);
  }, [confirming, reloadAll]);

  if (profile.status !== 'ready' || apps.status === 'idle' || apps.status === 'loading') {
    return <LoadingState message="Loading…" />;
  }
  if (apps.status === 'error') {
    return (
      <ErrorState message={apps.message} retry={{ label: 'Try again', onPress: apps.reload }} />
    );
  }

  const p = profile.profile;
  const pending = apps.data.find((a) => a.status === 'pending');
  const day = (iso: string | null | undefined) =>
    iso ? formatMembershipDate(iso, campus.timeZone) : null;

  async function withdraw(id: string) {
    if (!supabase) return;
    setWithdrawError(null);
    const { error } = await supabase
      .from('active_member_applications')
      .update({ status: 'withdrawn' })
      .eq('id', id);
    if (error) {
      logger.warn('Withdraw failed', error);
      setWithdrawError(authErrorMessage(error));
      return;
    }
    apps.reload();
  }

  const runStripe = (kind: 'checkout' | 'portal') => {
    setBusy(kind);
    setActionError(null);
    (kind === 'checkout' ? openActiveMemberCheckout() : openActiveMemberPortal())
      .catch((e: unknown) => {
        logger.error('Active Member billing failed', e);
        setActionError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      })
      .finally(() => setBusy(null));
  };

  const runPlayPurchase = () => {
    if (playOffer.status !== 'ready') return;
    setBusy('checkout');
    setActionError(null);
    setPlayNotice(null);
    purchasePlaySubscription('active_member', playOffer.data.offerToken)
      .then((outcome) => {
        if (outcome.kind === 'purchased') {
          reloadAll();
        } else if (outcome.kind === 'pending') {
          setPlayNotice({ tone: 'brand', title: 'Payment pending', message: outcome.message });
        } else if (outcome.kind === 'canceled') {
          setPlayNotice({ message: 'Purchase canceled. You weren’t charged.' });
        } else if (outcome.kind === 'already_owned') {
          setPlayNotice({ tone: 'brand', message: outcome.message });
        } else {
          setActionError(outcome.message);
        }
      })
      .catch((e: unknown) => {
        logger.error('Active Member Play purchase failed', e);
        setActionError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      })
      .finally(() => setBusy(null));
  };

  const runPlayRestore = () => {
    setBusy('restore');
    setActionError(null);
    setPlayNotice(null);
    restorePlayPurchases('active_member')
      .then((outcome) => {
        if (outcome.restored) {
          reloadAll();
          setPlayNotice({ tone: 'brand', message: outcome.message });
        } else {
          setPlayNotice({ message: outcome.message });
        }
      })
      .catch((e: unknown) => {
        logger.error('Active Member Play restore failed', e);
        setActionError(e instanceof Error ? e.message : 'Could not restore purchases. Try again.');
      })
      .finally(() => setBusy(null));
  };

  const runPlayManage = () => {
    setBusy('portal');
    setActionError(null);
    openPlaySubscriptionManagement('active_member')
      .catch((e: unknown) => {
        logger.error('Open Google Play subscription management failed', e);
        setActionError(
          e instanceof Error ? e.message : 'Could not open Google Play subscriptions.',
        );
      })
      .finally(() => setBusy(null));
  };

  const activeSource =
    view && (view.kind === 'active' || view.kind === 'canceling' || view.kind === 'past_due')
      ? view.membership.source
      : null;

  const manageSection = (() => {
    if (!activeSource) return null;
    if (usePlay) {
      if (activeSource === 'google_play') {
        return (
          <Button
            label="Manage in Google Play"
            variant="outline"
            loading={busy === 'portal'}
            disabled={busy !== null}
            accessibilityHint="Opens Google Play to manage or cancel your subscription"
            onPress={runPlayManage}
          />
        );
      }
      return (
        <Notice message="Your subscription is active from another device. Manage it where you originally subscribed." />
      );
    }
    if (activeSource === 'google_play') {
      return (
        <Notice message="Your subscription is managed through Google Play. Open Google Play on your Android device to manage or cancel it." />
      );
    }
    return (
      <Button
        label="Manage subscription"
        variant="outline"
        loading={busy === 'portal'}
        disabled={busy !== null}
        accessibilityHint="Opens Stripe in your browser to cancel, update your card or see receipts"
        onPress={() => runStripe('portal')}
      />
    );
  })();

  const applications = (
    <>
      {apps.data.length > 0 ? <Text variant="heading">Your applications</Text> : null}
      {apps.data.map((a) => (
        <ApplicationCard key={a.id} app={a} />
      ))}
    </>
  );

  if (p.account_type === 'active_member') {
    let body: ReactNode = null;
    if (status.status === 'loading' || status.status === 'idle') {
      body = <Text color="textMuted">Checking your subscription…</Text>;
    } else if (status.status === 'error') {
      body = (
        <ErrorState
          message={status.message}
          retry={{ label: 'Try again', onPress: status.reload }}
        />
      );
    } else if (view) {
      switch (view.kind) {
        case 'active':
          body = (
            <>
              <Text>Paid subscription · renews automatically</Text>
              <Text color="textMuted">
                Since {day(view.membership.starts_at)}
                {view.renewsOn ? ' · next payment ' + day(view.renewsOn) : ''}
              </Text>
            </>
          );
          break;
        case 'canceling':
          body = (
            <>
              <Text>Canceled · won’t renew</Text>
              <Text color="textMuted">
                {view.endsOn
                  ? 'Your creator tools stay on until ' + day(view.endsOn) + '.'
                  : 'Your creator tools stay on until the end of this billing period.'}
              </Text>
            </>
          );
          break;
        case 'past_due':
          body = <Text>Payment didn’t go through</Text>;
          break;
        case 'ended':
          body = (
            <Text color="textMuted">
              Your Active Member subscription ended
              {view.endedOn ? ' on ' + day(view.endedOn) : ''}. Your approval stays, so you can
              subscribe again any time.
            </Text>
          );
          break;
        default:
          body = (
            <Text color="textMuted">
              Your application was approved. Subscribe to turn on your creator tools.
            </Text>
          );
      }
    }
    const isActive = paid || (status.status === 'ready' && status.data.active);

    const priceCard = usePlay ? (
      playOffer.status === 'ready' ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="heading">{playOffer.data.displayPrice} / month</Text>
          <Text color="textMuted">
            Billed through Google Play. Cancel any time in Google Play — it stays on until the end
            of the period you paid for.
          </Text>
        </View>
      ) : playOffer.status === 'error' ? (
        <ErrorState
          message={playOffer.message}
          retry={{ label: 'Try again', onPress: playOffer.reload }}
        />
      ) : (
        <Text color="textMuted">Loading Google Play subscription…</Text>
      )
    ) : price.status === 'ready' ? (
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
        {!usePlay && params.billing === 'checkout-canceled' && !paid ? (
          <Notice message="Checkout canceled. You weren’t charged." />
        ) : null}
        {playNotice ? (
          <Notice tone={playNotice.tone} title={playNotice.title} message={playNotice.message} />
        ) : null}
        {actionError ? <Notice tone="error" message={actionError} /> : null}

        <Card>
          <View style={{ gap: spacing.sm }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.sm,
                flexWrap: 'wrap',
              }}
            >
              <Text variant="heading">
                {isActive ? 'You’re an Active Member' : 'Active Member'}
              </Text>
              {isActive ? <Badge label="Active" tone="green" /> : null}
              {view?.kind === 'canceling' ? <Badge label="Ends soon" tone="orange" /> : null}
              {view?.kind === 'past_due' ? <Badge label="Past due" tone="brand" /> : null}
              {view?.kind === 'unpaid' ? <Badge label="Approved" tone="green" /> : null}
            </View>
            {body}
          </View>
        </Card>

        {view?.kind === 'unpaid' ? (
          <Notice
            tone="brand"
            title="Subscribe to activate"
            message="You’re approved as an Active Member. Subscribe to turn on your creator tools."
          />
        ) : null}

        {view?.kind === 'past_due' ? (
          <>
            <Notice
              tone="error"
              title="Update your payment method"
              message={
                usePlay && activeSource === 'google_play'
                  ? 'Your last Google Play payment didn’t go through, so your creator tools are paused. Update your payment method in Google Play and they turn back on when the payment goes through.'
                  : 'Your last Active Member payment didn’t go through, so your creator tools are paused. Update your payment method and they turn back on when the payment goes through.'
              }
            />
            {manageSection}
          </>
        ) : null}

        {view?.kind === 'active' || view?.kind === 'canceling' ? manageSection : null}

        <Text variant="subheading">{isActive ? 'What you can do' : 'What Active Member adds'}</Text>
        <Card>
          <View style={{ gap: spacing.xs }}>
            {ACTIVE_MEMBER_BENEFITS.map((b) => (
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
            <Notice message="If your subscription ends, your creator tools turn off but your approval stays. Your events, posts and organization stay up." />
          </>
        ) : null}

        {wantsPrice ? (
          usePlay ? (
            <>
              <Card>{priceCard}</Card>
              <Button
                label={
                  view?.kind === 'ended'
                    ? 'Subscribe again with Google Play'
                    : 'Subscribe with Google Play'
                }
                loading={busy === 'checkout'}
                disabled={busy !== null || playOffer.status !== 'ready'}
                accessibilityHint="Opens Google Play to subscribe to Active Member"
                onPress={runPlayPurchase}
              />
              <Button
                label="Restore purchases"
                variant="outline"
                loading={busy === 'restore'}
                disabled={busy !== null}
                accessibilityHint="Checks Google Play for an existing Active Member subscription"
                onPress={runPlayRestore}
              />
              <Text color="textMuted">
                Payment is charged to your Google Play account at confirmation of purchase and
                renews automatically unless canceled in Google Play.
              </Text>
            </>
          ) : (
            <>
              <Card>{priceCard}</Card>
              <Button
                label={view?.kind === 'ended' ? 'Subscribe again' : 'Subscribe to Active Member'}
                loading={busy === 'checkout'}
                disabled={busy !== null || price.status !== 'ready'}
                accessibilityHint="Opens Stripe’s secure checkout in your browser"
                onPress={() => runStripe('checkout')}
              />
              <Text color="textMuted">
                Opens Stripe’s secure checkout in your browser. Get Active never sees your card
                details.
              </Text>
              {status.status === 'ready' && status.data.has_customer && view?.kind === 'ended' ? (
                <Button
                  label="Receipts and billing history"
                  variant="ghost"
                  disabled={busy !== null}
                  onPress={() => runStripe('portal')}
                />
              ) : null}
            </>
          )
        ) : null}
        {applications}
      </Screen>
    );
  }

  return (
    <Screen keyboardAware edges={['left', 'right']}>
      <Text color="textMuted">
        Active Members can create events and posts, manage organization profiles and see analytics
        for their events. Your university reviews every application. After approval, Active Member
        is a monthly subscription.
      </Text>
      {p.account_type !== 'student' ? (
        <Notice message="Active Member applications are for verified Students. Your account type already has its own permissions." />
      ) : pending ? (
        <>
          <Notice
            title="Application in review"
            message="We’ll update this page once a reviewer decides."
          />
          {withdrawError ? <Notice tone="error" message={withdrawError} /> : null}
          <Button
            label="Withdraw application"
            variant="outline"
            onPress={() => void withdraw(pending.id)}
          />
        </>
      ) : (
        <ApplyForm profile={p} onSubmitted={apps.reload} />
      )}
      {applications}
    </Screen>
  );
}
