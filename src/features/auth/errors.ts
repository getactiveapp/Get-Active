import { isAuthError, type AuthError, type PostgrestError } from '@supabase/supabase-js';

/**
 * Turns Supabase Auth / PostgREST errors into messages people can act on.
 * Unknown errors keep a generic message; callers log the original.
 */
export function authErrorMessage(error: unknown): string {
  if (isAuthError(error)) return fromAuthError(error);
  if (isPostgrestError(error)) {
    if (error.code === '42501') return 'You don’t have permission to do that.';
    if (error.message) return error.message;
  }
  if (error instanceof Error && /pkce|code verifier/i.test(error.message)) {
    return 'This link was opened on a different device or from an older email. Open the latest link on the same phone where you requested it, or enter the confirmation code from the email instead.';
  }
  if (error instanceof Error && /network|fetch/i.test(error.message)) {
    return 'We couldn’t reach Get Active. Check your connection and try again.';
  }
  return 'Something went wrong. Please try again.';
}

function fromAuthError(error: AuthError): string {
  switch (error.code) {
    case 'invalid_credentials':
      return 'That email and password don’t match an account.';
    case 'email_not_confirmed':
      return 'Confirm your email first. We sent you a link and a code.';
    case 'user_already_exists':
    case 'email_exists':
      return 'An account with that email already exists. Try signing in.';
    case 'weak_password':
      return 'Choose a stronger password: at least 10 characters with uppercase, lowercase and a number.';
    case 'same_password':
      return 'Choose a password you haven’t used for this account.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
    case 'over_sms_send_rate_limit':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'otp_expired':
      return 'That code or link has expired. Request a new one.';
    case 'flow_state_not_found':
    case 'flow_state_expired':
    case 'bad_code_verifier':
    case 'pkce_code_verifier_not_found':
      return 'This link was opened on a different device or from an older email. Open the latest link on the same phone where you requested it, or enter the confirmation code from the email instead.';
    case 'unexpected_failure':
      return signupDatabaseMessage(error.message);
    case 'reauthentication_needed':
      return 'For security, sign out and sign back in (or use Forgot password) before changing your password.';
    case 'session_not_found':
    case 'refresh_token_not_found':
      return 'Your session ended. Sign in again.';
    default:
      break;
  }
  if (error.status === 429) return 'Too many attempts. Wait a few minutes and try again.';
  if (/database error saving new user/i.test(error.message)) {
    return signupDatabaseMessage(error.message);
  }
  if (/pkce|code verifier/i.test(error.message)) {
    return 'This link was opened on a different device or from an older email. Open the latest link on the same phone where you requested it, or enter the confirmation code from the email instead.';
  }
  if (error.name === 'AuthRetryableFetchError') {
    return 'We couldn’t reach Get Active. Check your connection and try again.';
  }
  return error.message || 'Something went wrong. Please try again.';
}

/**
 * Supabase Auth hides the trigger's GA_SIGNUP message behind "Database error
 * saving new user"; the sign-up form pre-checks the same rules so this is rare.
 */
function signupDatabaseMessage(message: string): string {
  const match = /GA_SIGNUP: (.*)$/.exec(message);
  if (match?.[1]) return match[1];
  return 'We couldn’t create that account. Check that your email matches your account type and university, then try again.';
}

function isPostgrestError(error: unknown): error is PostgrestError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'message' in error &&
    'details' in error
  );
}
