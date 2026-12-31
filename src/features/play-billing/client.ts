import {
  deepLinkToSubscriptionsAndroid,
  ErrorCode,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type ProductSubscriptionAndroid,
  type Purchase,
  type PurchaseAndroid,
} from 'expo-iap';
import { Linking, Platform } from 'react-native';

import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';

import {
  PLAY_BASE_PLAN_ID,
  PLAY_PACKAGE_NAME,
  PLAY_PRODUCT_IDS,
  type PlayBillingPlan,
} from './constants';

export interface PlaySubscriptionOffer {
  plan: PlayBillingPlan;
  productId: string;
  basePlanId: string;
  displayPrice: string;
  offerToken: string;
  title: string;
  description: string;
}

export type PlayPurchaseOutcome =
  | { kind: 'purchased'; active: boolean }
  | { kind: 'pending'; message: string }
  | { kind: 'canceled' }
  | { kind: 'already_owned'; message: string }
  | { kind: 'error'; message: string };

export interface PlayRestoreOutcome {
  restored: boolean;
  message: string;
}

interface PrepareResponse {
  eligible?: boolean;
  product_id?: string;
  base_plan_id?: string;
  package_name?: string;
  obfuscated_account_id?: string;
  error?: string;
}

interface VerifyResponse {
  status?: string;
  active?: boolean;
  acknowledged?: boolean;
  message?: string;
  error?: string;
}

interface RestoreResponse {
  active?: boolean;
  message?: string;
  error?: string;
}

const PURCHASE_TIMEOUT_MS = 120_000;

async function extractFunctionError(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === 'object' && 'context' in error) {
    const ctx = (error as { context?: { json?: () => Promise<unknown> } }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const body = (await ctx.json()) as { error?: unknown };
        if (typeof body?.error === 'string' && body.error.trim()) return body.error;
      } catch {
        // fall through
      }
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function isAndroidPurchase(p: Purchase): p is PurchaseAndroid {
  return p.store === 'google' || 'isAcknowledgedAndroid' in p || Platform.OS === 'android';
}

function mapIapError(err: {
  code?: ErrorCode | string | null;
  message?: string;
}): PlayPurchaseOutcome {
  if (err.code === ErrorCode.UserCancelled) {
    return { kind: 'canceled' };
  }
  if (err.code === ErrorCode.AlreadyOwned) {
    return {
      kind: 'already_owned',
      message:
        'Google Play shows you already own this subscription. Tap Restore purchases to sync it with your account.',
    };
  }
  if (err.code === ErrorCode.BillingUnavailable || err.code === ErrorCode.ServiceDisconnected) {
    return {
      kind: 'error',
      message:
        'Google Play Billing is unavailable on this device right now. Check your Google Play account and try again.',
    };
  }
  return {
    kind: 'error',
    message: err.message || 'Google Play could not complete the purchase. Please try again.',
  };
}

/**
 * Fetches the live Google Play subscription product & base plan offer for Android.
 * Never returns a fabricated price if Google Play is unavailable or the product isn't published.
 */
export async function fetchPlaySubscriptionProduct(
  plan: PlayBillingPlan,
): Promise<PlaySubscriptionOffer> {
  if (Platform.OS !== 'android') {
    throw new Error('Google Play Billing is only available on Android.');
  }
  const productId = PLAY_PRODUCT_IDS[plan];
  await initConnection();
  const products = await fetchProducts({ skus: [productId], type: 'subs' });
  const list = Array.isArray(products) ? products : [];
  const product = list.find(
    (item): item is ProductSubscriptionAndroid =>
      item.id === productId && item.platform === 'android',
  );

  if (!product || (product.productStatusAndroid && product.productStatusAndroid !== 'ok')) {
    throw new Error(
      'This subscription is not available in Google Play yet. Please try again later.',
    );
  }

  const offers = Array.isArray(product.subscriptionOffers) ? product.subscriptionOffers : [];
  const matchingOffer =
    offers.find((o) => o.basePlanIdAndroid === PLAY_BASE_PLAN_ID && o.offerTokenAndroid) ??
    offers.find((o) => Boolean(o.offerTokenAndroid));

  if (!matchingOffer?.offerTokenAndroid) {
    throw new Error('No active Google Play offer is available for this plan yet.');
  }

  return {
    plan,
    productId,
    basePlanId: matchingOffer.basePlanIdAndroid ?? PLAY_BASE_PLAN_ID,
    displayPrice: matchingOffer.displayPrice || product.displayPrice,
    offerToken: matchingOffer.offerTokenAndroid,
    title: product.title,
    description: product.description,
  };
}

/**
 * Runs the full Android Google Play subscription purchase flow:
 * 1. Server pre-check (play-billing prepare) to enforce eligibility & block Stripe/Play duplicates.
 * 2. Launch Google Play Billing sheet with obfuscatedAccountId = server-provided SHA-256 hash.
 * 3. Server-side verification (play-billing verify -> purchases.subscriptionsv2.get).
 * 4. Acknowledge ONLY AFTER server verification and entitlement grant succeed.
 */
export async function purchasePlaySubscription(
  plan: PlayBillingPlan,
  offerToken: string,
): Promise<PlayPurchaseOutcome> {
  if (Platform.OS !== 'android') {
    return { kind: 'error', message: 'Google Play Billing is only available on Android.' };
  }
  if (!supabase) {
    return { kind: 'error', message: 'Backend is not configured.' };
  }

  // 1. Server eligibility & cross-provider duplicate check
  const { data: prepData, error: prepError } = await supabase.functions.invoke<PrepareResponse>(
    'play-billing',
    { body: { action: 'prepare', plan } },
  );
  if (prepError || !prepData?.eligible || !prepData.obfuscated_account_id) {
    const message =
      prepData?.error ??
      (await extractFunctionError(prepError, 'Could not start Google Play checkout.'));
    return { kind: 'error', message };
  }

  const productId = prepData.product_id ?? PLAY_PRODUCT_IDS[plan];
  const obfuscatedAccountId = prepData.obfuscated_account_id;

  await initConnection();

  // 2. Listen for purchase result BEFORE launching the Play sheet
  return new Promise<PlayPurchaseOutcome>((resolve) => {
    let settled = false;
    let updateSub: { remove: () => void } | null = null;
    let errorSub: { remove: () => void } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: PlayPurchaseOutcome) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      updateSub?.remove();
      errorSub?.remove();
      resolve(outcome);
    };

    timer = setTimeout(() => {
      finish({
        kind: 'error',
        message:
          'Google Play took too long to respond. If you completed the purchase, tap Restore purchases.',
      });
    }, PURCHASE_TIMEOUT_MS);

    updateSub = purchaseUpdatedListener((purchase: Purchase) => {
      if (purchase.productId !== productId) return;

      if (purchase.purchaseState === 'pending') {
        finish({
          kind: 'pending',
          message:
            'Your payment is pending with Google Play. Your membership will turn on automatically once Google Play finishes processing it.',
        });
        return;
      }

      if (purchase.purchaseState !== 'purchased' || !purchase.purchaseToken) {
        finish({
          kind: 'error',
          message: 'Google Play did not return a valid purchase token. Please try again.',
        });
        return;
      }

      // 3. Verify purchase token on the server BEFORE acknowledging
      void (async () => {
        if (!supabase) {
          finish({ kind: 'error', message: 'Backend is not configured.' });
          return;
        }
        const { data: verifyData, error: verifyError } =
          await supabase.functions.invoke<VerifyResponse>('play-billing', {
            body: {
              action: 'verify',
              plan,
              purchase_token: purchase.purchaseToken,
              product_id: productId,
            },
          });

        if (verifyError) {
          const message = await extractFunctionError(
            verifyError,
            'We could not verify your Google Play purchase yet. Tap Restore purchases in a moment.',
          );
          finish({ kind: 'error', message });
          return;
        }

        if (verifyData?.status === 'pending') {
          finish({
            kind: 'pending',
            message:
              verifyData.message ??
              'Your payment is pending with Google Play. Your membership will turn on automatically once payment completes.',
          });
          return;
        }

        if (!verifyData?.active) {
          finish({
            kind: 'error',
            message:
              verifyData?.error ??
              verifyData?.message ??
              'Google Play did not confirm an active subscription.',
          });
          return;
        }

        // 4. Server verified and granted entitlement. If server ack transiently failed, acknowledge client-side.
        const alreadyAcked =
          Boolean(verifyData.acknowledged) ||
          (isAndroidPurchase(purchase) && Boolean(purchase.isAcknowledgedAndroid));
        if (!alreadyAcked) {
          try {
            await finishTransaction({ purchase, isConsumable: false });
          } catch (ackErr) {
            logger.warn('Client finishTransaction after server verify failed', ackErr);
          }
        }

        finish({ kind: 'purchased', active: true });
      })();
    });

    errorSub = purchaseErrorListener((err) => {
      finish(mapIapError(err));
    });

    void requestPurchase({
      type: 'subs',
      request: {
        google: {
          skus: [productId],
          subscriptionOffers: [{ sku: productId, offerToken }],
          obfuscatedAccountId,
        },
      },
    }).catch((err: unknown) => {
      if (err && typeof err === 'object' && 'code' in err) {
        finish(mapIapError(err as { code?: ErrorCode | string | null; message?: string }));
      } else {
        finish({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Could not open Google Play checkout.',
        });
      }
    });
  });
}

/**
 * Restores active Google Play subscriptions for the signed-in user by verifying
 * available Play purchases through the server-side play-billing function.
 */
export async function restorePlayPurchases(plan: PlayBillingPlan): Promise<PlayRestoreOutcome> {
  if (Platform.OS !== 'android') {
    return { restored: false, message: 'Google Play Billing is only available on Android.' };
  }
  if (!supabase) {
    return { restored: false, message: 'Backend is not configured.' };
  }

  await initConnection();
  const available = await getAvailablePurchases();
  const productId = PLAY_PRODUCT_IDS[plan];
  const matching = (Array.isArray(available) ? available : [])
    .filter(
      (p) =>
        p.productId === productId &&
        typeof p.purchaseToken === 'string' &&
        p.purchaseToken.length > 0,
    )
    .map((p) => ({
      plan,
      purchase_token: p.purchaseToken as string,
      product_id: p.productId,
    }));

  if (matching.length === 0) {
    return {
      restored: false,
      message: 'No active Google Play subscription was found for this account.',
    };
  }

  const { data, error } = await supabase.functions.invoke<RestoreResponse>('play-billing', {
    body: { action: 'restore', purchases: matching },
  });
  if (error) {
    const message = await extractFunctionError(
      error,
      'Could not restore your Google Play subscription. Try again.',
    );
    return { restored: false, message };
  }

  return {
    restored: Boolean(data?.active),
    message:
      data?.message ??
      (data?.active
        ? 'Your Google Play subscription has been restored.'
        : 'No active Google Play subscription was found for this account.'),
  };
}

/** Opens Google Play's native subscription management screen for this plan. */
export async function openPlaySubscriptionManagement(plan: PlayBillingPlan): Promise<void> {
  const productId = PLAY_PRODUCT_IDS[plan];
  try {
    await deepLinkToSubscriptionsAndroid({
      skuAndroid: productId,
      packageNameAndroid: PLAY_PACKAGE_NAME,
    });
  } catch {
    const url =
      'https://play.google.com/store/account/subscriptions?sku=' +
      encodeURIComponent(productId) +
      '&package=' +
      encodeURIComponent(PLAY_PACKAGE_NAME);
    await Linking.openURL(url);
  }
}
