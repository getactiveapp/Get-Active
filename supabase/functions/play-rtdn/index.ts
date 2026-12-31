/**
 * Google Play Real-time Developer Notifications (RTDN) Pub/Sub push endpoint.
 *
 * Authenticates every incoming Pub/Sub push by verifying Google's OIDC JWT
 * (RS256 against Google's public JWKS, matching GOOGLE_PLAY_RTDN_AUDIENCE and
 * optional GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL).
 *
 * Fails closed: returns 503 if GOOGLE_PLAY_SERVICE_ACCOUNT_JSON or
 * GOOGLE_PLAY_RTDN_AUDIENCE is not configured, and 401 on invalid/missing OIDC JWT.
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

import {
  createGooglePlayClient,
  DEFAULT_PLAY_PACKAGE_NAME,
  parseServiceAccountJson,
  type BillingPlan,
} from './lib/play-api.ts';
import { verifyGoogleOidcToken } from './lib/oidc.ts';
import { processRtdnEnvelope, type PubSubPushEnvelope } from './lib/rtdn.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const expectedAudience = Deno.env.get('GOOGLE_PLAY_RTDN_AUDIENCE')?.trim();
  const expectedEmail = Deno.env.get('GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL')?.trim() || undefined;
  const creds = parseServiceAccountJson(Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON'));

  if (!supabaseUrl || !serviceKey || !expectedAudience || !creds) {
    return json({ error: 'Google Play RTDN endpoint is not configured yet.' }, 503);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const oidcToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!oidcToken) {
    return json({ error: 'Missing OIDC bearer token.' }, 401);
  }

  const verified = await verifyGoogleOidcToken(oidcToken, {
    expectedAudience,
    expectedEmail,
  });
  if (!verified.ok) {
    console.warn('play-rtdn: OIDC verification rejected', verified.reason);
    return json({ error: 'Invalid OIDC token.' }, 401);
  }

  let envelope: PubSubPushEnvelope;
  try {
    envelope = (await req.json()) as PubSubPushEnvelope;
  } catch {
    return json({ error: 'Invalid JSON payload.' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const play = createGooglePlayClient(creds);
  const packageName = Deno.env.get('GOOGLE_PLAY_PACKAGE_NAME')?.trim() || DEFAULT_PLAY_PACKAGE_NAME;

  try {
    const result = await processRtdnEnvelope({
      envelope,
      expectedPackageName: packageName,
      play,
      db: {
        async lookupUserForToken(tokenHash, obfuscatedAccountId) {
          const { data, error } = await admin.rpc('play_lookup_user_for_token', {
            p_token_hash: tokenHash,
            p_obfuscated_account_id: obfuscatedAccountId,
          });
          if (error) throw new Error(error.message);
          return (data ?? { found: false }) as {
            found: boolean;
            user_id?: string;
            plan?: BillingPlan | null;
          };
        },
        async applySubscription(params) {
          const { data, error } = await admin.rpc('play_apply_subscription', params);
          if (error) throw new Error(error.message);
          return String(data ?? 'applied');
        },
        async markAcknowledged(tokenHash) {
          await admin.rpc('play_mark_acknowledged', { p_token_hash: tokenHash });
        },
      },
    });
    return json({ ok: result.httpStatus < 400, outcome: result.outcome }, result.httpStatus);
  } catch (err) {
    console.error('play-rtdn: processing error', err instanceof Error ? err.message : 'unknown');
    // Return 500 so Pub/Sub retries transient Google Play API or DB errors.
    return json({ error: 'Temporary processing error' }, 500);
  }
});
