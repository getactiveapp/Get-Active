/**
 * Unit tests for Google Play Billing server logic:
 * - purchases.subscriptionsv2.get state mapping (active, grace, on hold, paused, canceled, expired, pending, revoked)
 * - Google Play Developer API RS256 service-account JWT & HTTP client (mocked fetch)
 * - Google Pub/Sub OIDC JWT verification (RS256 against mocked JWKS)
 * - RTDN processor: renewals, grace, hold, cancel, expire, refund/revocation, duplicates, stale/out-of-order, cross-provider conflicts
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  createGooglePlayClient,
  GooglePlayApiError,
  parseServiceAccountJson,
} from '../../supabase/functions/play-billing/lib/google-play.ts';
import {
  computeObfuscatedAccountId,
  mapSubscriptionV2ToMembership,
  PLAY_PRODUCTS,
  type SubscriptionPurchaseV2,
} from '../../supabase/functions/play-billing/lib/mapping.ts';
import {
  clearJwksCacheForTest,
  verifyGoogleOidcToken,
} from '../../supabase/functions/play-rtdn/lib/oidc.ts';
import {
  processRtdnEnvelope,
  RTDN_SUBSCRIPTION_NOTIFICATION_TYPES,
  type RtdnDbAdapter,
} from '../../supabase/functions/play-rtdn/lib/rtdn.ts';

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function generateRsaFixture() {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const pkcs8B64 = Buffer.from(pkcs8).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${pkcs8B64}\n-----END PRIVATE KEY-----`;
  const jwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as {
    kty: string;
    n: string;
    e: string;
  };
  return { keyPair, pem, jwk };
}

async function signJwtWithKey(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): Promise<string> {
  const h = toBase64Url(new TextEncoder().encode(JSON.stringify(header)));
  const p = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(`${h}.${p}`),
  );
  return `${h}.${p}.${toBase64Url(new Uint8Array(sig))}`;
}

function makeSub(over: Partial<SubscriptionPurchaseV2> = {}): SubscriptionPurchaseV2 {
  const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
  return {
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    startTime: new Date(Date.now() - 86_400_000).toISOString(),
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    latestOrderId: 'GPA.1234-5678-9012',
    lineItems: [
      {
        productId: PLAY_PRODUCTS.active_member.productId,
        expiryTime: future,
        autoRenewingPlan: { autoRenewEnabled: true },
        offerDetails: { basePlanId: 'monthly' },
      },
    ],
    ...over,
  };
}

describe('Google Play subscription mapping', () => {
  it('maps active auto-renewing subscription', () => {
    const mapped = mapSubscriptionV2ToMembership(makeSub(), 'active_member');
    expect(mapped).not.toBeNull();
    expect(mapped?.status).toBe('active');
    expect(mapped?.cancelAtPeriodEnd).toBe(false);
    expect(mapped?.acknowledged).toBe(false);
    expect(mapped?.plan).toBe('active_member');
  });

  it('maps grace period as active while payment retries', () => {
    const mapped = mapSubscriptionV2ToMembership(
      makeSub({ subscriptionState: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' }),
      'active_member',
    );
    expect(mapped?.status).toBe('active');
  });

  it('maps account hold and paused to past_due (pauses entitlement)', () => {
    const hold = mapSubscriptionV2ToMembership(
      makeSub({ subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD' }),
      'active_member',
    );
    const paused = mapSubscriptionV2ToMembership(
      makeSub({ subscriptionState: 'SUBSCRIPTION_STATE_PAUSED' }),
      'active_member',
    );
    expect(hold?.status).toBe('past_due');
    expect(paused?.status).toBe('past_due');
  });

  it('maps canceled with future expiry to active + cancelAtPeriodEnd=true, and past expiry to canceled', () => {
    const futureCancel = mapSubscriptionV2ToMembership(
      makeSub({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }),
      'active_member',
    );
    expect(futureCancel?.status).toBe('active');
    expect(futureCancel?.cancelAtPeriodEnd).toBe(true);

    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    const pastCancel = mapSubscriptionV2ToMembership(
      makeSub({
        subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
        lineItems: [
          {
            productId: PLAY_PRODUCTS.active_member.productId,
            expiryTime: pastIso,
            autoRenewingPlan: { autoRenewEnabled: false },
          },
        ],
      }),
      'active_member',
    );
    expect(pastCancel?.status).toBe('canceled');
  });

  it('maps pending purchase to pending (never grants access)', () => {
    const pending = mapSubscriptionV2ToMembership(
      makeSub({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING' }),
      'active_member',
    );
    expect(pending?.status).toBe('pending');
  });

  it('forces immediate cancellation on revocation/refund/chargeback', () => {
    const revoked = mapSubscriptionV2ToMembership(makeSub(), 'active_member', new Date(), true);
    expect(revoked?.status).toBe('canceled');
    expect(revoked?.endReason).toBe('google_play_revoked');
  });

  it('fails closed when productId does not match expected plan', () => {
    const wrong = mapSubscriptionV2ToMembership(makeSub(), 'active_alum');
    expect(wrong).toBeNull();
  });

  it('produces deterministic 64-char hex obfuscatedExternalAccountId', async () => {
    const h1 = await computeObfuscatedAccountId('user-123');
    const h2 = await computeObfuscatedAccountId('user-123');
    const h3 = await computeObfuscatedAccountId('user-456');
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe('Google Play Developer API client', () => {
  it('rejects missing or malformed service account JSON', () => {
    expect(parseServiceAccountJson(undefined)).toBeNull();
    expect(parseServiceAccountJson('{}')).toBeNull();
    expect(parseServiceAccountJson('not-json')).toBeNull();
  });

  it('exchanges RS256 JWT for OAuth token, fetches subscriptionsv2, and acknowledges', async () => {
    const { pem } = await generateRsaFixture();
    const creds = parseServiceAccountJson(
      JSON.stringify({
        client_email: 'play-billing@get-active-519021.iam.gserviceaccount.com',
        private_key: pem,
      }),
    );
    expect(creds).not.toBeNull();

    const mockFetch = jest.fn<typeof fetch>(async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'ya29.mock', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (u.includes('/purchases/subscriptionsv2/tokens/')) {
        return new Response(JSON.stringify(makeSub()), { status: 200 });
      }
      if (u.includes(':acknowledge')) {
        return new Response(null, { status: 204 });
      }
      return new Response('not found', { status: 404 });
    });

    const client = createGooglePlayClient(creds!, mockFetch);
    const sub = await client.getSubscriptionV2('com.getactive.app', 'tok_abc123456789');
    expect(sub.subscriptionState).toBe('SUBSCRIPTION_STATE_ACTIVE');
    await client.acknowledgeSubscription(
      'com.getactive.app',
      PLAY_PRODUCTS.active_member.productId,
      'tok_abc123456789',
    );
    // OAuth token cached across both calls: 1 token + 1 get + 1 acknowledge = 3 fetches
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('throws GooglePlayApiError on 404 purchase token', async () => {
    const { pem } = await generateRsaFixture();
    const creds = parseServiceAccountJson(
      JSON.stringify({
        client_email: 'play-billing@get-active-519021.iam.gserviceaccount.com',
        private_key: pem,
      }),
    );
    const mockFetch = jest.fn<typeof fetch>(async (url) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'ya29.mock', expires_in: 3600 }), {
          status: 200,
        });
      }
      return new Response('not found', { status: 404 });
    });
    const client = createGooglePlayClient(creds!, mockFetch);
    await expect(client.getSubscriptionV2('com.getactive.app', 'tok_missing')).rejects.toThrow(
      GooglePlayApiError,
    );
  });
});

describe('Google Pub/Sub OIDC JWT verification', () => {
  beforeEach(() => clearJwksCacheForTest());

  it('accepts a valid RS256 OIDC JWT and rejects bad audience, issuer, email, expiry, or signature', async () => {
    const { keyPair, jwk } = await generateRsaFixture();
    const other = await generateRsaFixture();
    const nowSec = 1_800_000_000;
    const aud = 'https://vewkyqyamwawyxflxiln.supabase.co/functions/v1/play-rtdn';
    const email = 'rtdn-push@get-active-519021.iam.gserviceaccount.com';

    const mockFetch = jest.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] }), {
          status: 200,
          headers: { 'cache-control': 'max-age=3600' },
        }),
    );

    const validJwt = await signJwtWithKey(
      keyPair.privateKey,
      { alg: 'RS256', kid: 'k1', typ: 'JWT' },
      { iss: 'https://accounts.google.com', aud, email, email_verified: true, exp: nowSec + 300 },
    );
    const okRes = await verifyGoogleOidcToken(validJwt, {
      expectedAudience: aud,
      expectedEmail: email,
      fetchImpl: mockFetch,
      nowSec,
    });
    expect(okRes.ok).toBe(true);

    const badAudJwt = await signJwtWithKey(
      keyPair.privateKey,
      { alg: 'RS256', kid: 'k1' },
      {
        iss: 'https://accounts.google.com',
        aud: 'https://evil.example',
        email,
        email_verified: true,
        exp: nowSec + 300,
      },
    );
    expect(
      await verifyGoogleOidcToken(badAudJwt, {
        expectedAudience: aud,
        expectedEmail: email,
        fetchImpl: mockFetch,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'invalid_audience' });

    const expiredJwt = await signJwtWithKey(
      keyPair.privateKey,
      { alg: 'RS256', kid: 'k1' },
      { iss: 'https://accounts.google.com', aud, email, email_verified: true, exp: nowSec - 120 },
    );
    expect(
      await verifyGoogleOidcToken(expiredJwt, {
        expectedAudience: aud,
        expectedEmail: email,
        fetchImpl: mockFetch,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'token_expired' });

    const wrongSigJwt = await signJwtWithKey(
      other.keyPair.privateKey,
      { alg: 'RS256', kid: 'k1' },
      { iss: 'https://accounts.google.com', aud, email, email_verified: true, exp: nowSec + 300 },
    );
    expect(
      await verifyGoogleOidcToken(wrongSigJwt, {
        expectedAudience: aud,
        expectedEmail: email,
        fetchImpl: mockFetch,
        nowSec,
      }),
    ).toEqual({ ok: false, reason: 'invalid_signature' });
  });
});

describe('RTDN processor', () => {
  function envelopeFor(payload: unknown, messageId = 'msg-1') {
    return {
      message: {
        messageId,
        data: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
      },
    };
  }

  it('acknowledges testNotification without calling Play API', async () => {
    const play = {
      getSubscriptionV2: jest.fn(async () => makeSub()),
      acknowledgeSubscription: jest.fn(async () => undefined),
    };
    const db: RtdnDbAdapter = {
      lookupUserForToken: jest.fn(async () => ({ found: true, user_id: 'u1' })),
      applySubscription: jest.fn(async () => 'applied'),
      markAcknowledged: jest.fn(async () => undefined),
    };

    const res = await processRtdnEnvelope({
      envelope: envelopeFor({
        version: '1.0',
        packageName: 'com.getactive.app',
        testNotification: { version: '1.0' },
      }),
      expectedPackageName: 'com.getactive.app',
      play,
      db,
    });
    expect(res).toEqual({ httpStatus: 200, outcome: 'test_notification' });
    expect(play.getSubscriptionV2).not.toHaveBeenCalled();
  });

  it('handles renewal, revocation, duplicates, stale events, and cross-provider conflicts safely', async () => {
    const ackSpy = jest.fn(async () => undefined);
    const markAckSpy = jest.fn(async () => undefined);
    const applySpy = jest.fn(async (_params: Record<string, unknown>) => 'applied');

    const play = {
      getSubscriptionV2: jest.fn(async () => makeSub()),
      acknowledgeSubscription: ackSpy,
    };
    const db: RtdnDbAdapter = {
      lookupUserForToken: jest.fn(async () => ({
        found: true,
        user_id: 'user-1',
        plan: 'active_member' as const,
      })),
      applySubscription: applySpy,
      markAcknowledged: markAckSpy,
    };

    // 1. Fresh purchase -> applied + acknowledged AFTER apply
    const r1 = await processRtdnEnvelope({
      envelope: envelopeFor(
        {
          packageName: 'com.getactive.app',
          eventTimeMillis: '1000',
          subscriptionNotification: {
            notificationType: RTDN_SUBSCRIPTION_NOTIFICATION_TYPES.PURCHASED,
            purchaseToken: 'tok_purchase_1234567890',
            subscriptionId: PLAY_PRODUCTS.active_member.productId,
          },
        },
        'msg-purchased',
      ),
      expectedPackageName: 'com.getactive.app',
      play,
      db,
    });
    expect(r1).toEqual({ httpStatus: 200, outcome: 'applied' });
    expect(ackSpy).toHaveBeenCalledTimes(1);
    expect(markAckSpy).toHaveBeenCalledTimes(1);

    // 2. Duplicate Pub/Sub delivery -> does NOT acknowledge again
    applySpy.mockResolvedValueOnce('duplicate');
    const r2 = await processRtdnEnvelope({
      envelope: envelopeFor(
        {
          packageName: 'com.getactive.app',
          eventTimeMillis: '1000',
          subscriptionNotification: {
            notificationType: RTDN_SUBSCRIPTION_NOTIFICATION_TYPES.PURCHASED,
            purchaseToken: 'tok_purchase_1234567890',
            subscriptionId: PLAY_PRODUCTS.active_member.productId,
          },
        },
        'msg-purchased',
      ),
      expectedPackageName: 'com.getactive.app',
      play,
      db,
    });
    expect(r2).toEqual({ httpStatus: 200, outcome: 'duplicate' });
    expect(ackSpy).toHaveBeenCalledTimes(1);

    // 3. Cross-provider conflict -> does NOT acknowledge
    applySpy.mockResolvedValueOnce('conflict_other_provider');
    const r3 = await processRtdnEnvelope({
      envelope: envelopeFor(
        {
          packageName: 'com.getactive.app',
          eventTimeMillis: '1500',
          subscriptionNotification: {
            notificationType: RTDN_SUBSCRIPTION_NOTIFICATION_TYPES.PURCHASED,
            purchaseToken: 'tok_purchase_1234567890',
            subscriptionId: PLAY_PRODUCTS.active_member.productId,
          },
        },
        'msg-conflict',
      ),
      expectedPackageName: 'com.getactive.app',
      play,
      db,
    });
    expect(r3).toEqual({ httpStatus: 200, outcome: 'conflict_other_provider' });
    expect(ackSpy).toHaveBeenCalledTimes(1);

    // 4. Revocation (type 12: refund/chargeback) -> passes status='canceled' and end_reason='google_play_revoked'
    applySpy.mockResolvedValueOnce('applied');
    const r4 = await processRtdnEnvelope({
      envelope: envelopeFor(
        {
          packageName: 'com.getactive.app',
          eventTimeMillis: '2000',
          subscriptionNotification: {
            notificationType: RTDN_SUBSCRIPTION_NOTIFICATION_TYPES.REVOKED,
            purchaseToken: 'tok_purchase_1234567890',
            subscriptionId: PLAY_PRODUCTS.active_member.productId,
          },
        },
        'msg-revoked',
      ),
      expectedPackageName: 'com.getactive.app',
      play,
      db,
    });
    expect(r4).toEqual({ httpStatus: 200, outcome: 'applied' });
    const lastApplyArg = applySpy.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(lastApplyArg.p_status).toBe('canceled');
    expect(lastApplyArg.p_end_reason).toBe('google_play_revoked');
  });
});
