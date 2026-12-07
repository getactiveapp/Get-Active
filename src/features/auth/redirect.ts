import * as Linking from 'expo-linking';

/** Deep link Supabase Auth emails send people back to (must be allow-listed). */
export function authRedirectUrl(): string {
  return Linking.createURL('auth-callback');
}

export type AuthCallback =
  | { kind: 'code'; code: string }
  | {
      kind: 'token_hash';
      tokenHash: string;
      type: 'signup' | 'email' | 'recovery' | 'email_change';
    }
  | { kind: 'error'; message: string }
  | { kind: 'invalid' };

const TOKEN_TYPES = ['signup', 'email', 'recovery', 'email_change'] as const;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Interprets the query parameters on getactive*://auth-callback. */
export function parseAuthCallback(
  params: Record<string, string | string[] | undefined>,
): AuthCallback {
  const errorDescription = first(params.error_description) ?? first(params.error);
  if (errorDescription) {
    return { kind: 'error', message: errorDescription.replace(/\+/g, ' ') };
  }
  const code = first(params.code);
  if (code) return { kind: 'code', code };
  const tokenHash = first(params.token_hash);
  const type = first(params.type);
  if (tokenHash && type && (TOKEN_TYPES as readonly string[]).includes(type)) {
    return { kind: 'token_hash', tokenHash, type: type as (typeof TOKEN_TYPES)[number] };
  }
  return { kind: 'invalid' };
}
