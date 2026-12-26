import { supabase } from '@/lib/supabase';
import type { University, UniversityEmailRule } from '@/types/database';

import { authRedirectUrl } from './redirect';
import { normalizeEmail, signUpMetadata, type SignUpForm } from './validation';

/**
 * Thin wrappers around Supabase Auth. Each throws the original error so
 * screens can show `authErrorMessage(error)` and log the detail.
 */

function client() {
  if (!supabase) throw new Error('Get Active is not connected to its backend in this build.');
  return supabase;
}

export interface SignUpOptions {
  universities: University[];
  rules: UniversityEmailRule[];
}

export async function loadSignUpOptions(): Promise<SignUpOptions> {
  const c = client();
  const [universities, rules] = await Promise.all([
    c.from('universities').select('*').eq('is_active', true).order('name'),
    c.from('university_email_rules').select('*'),
  ]);
  if (universities.error) throw universities.error;
  if (rules.error) throw rules.error;
  return { universities: universities.data, rules: rules.data };
}

/** Server-side pre-check (public.check_signup_email); the trigger enforces it again. */
export async function checkSignUpEmail(form: SignUpForm): Promise<boolean> {
  if (!form.universityId) return false;
  const { data, error } = await client().rpc('check_signup_email', {
    p_university_id: form.universityId,
    p_account_type: form.accountType,
    p_email: normalizeEmail(form.email),
  });
  if (error) throw error;
  return data === true;
}

export type SignUpResult = { needsConfirmation: boolean; alreadyExists?: boolean };

export async function signUp(form: SignUpForm): Promise<SignUpResult> {
  const { data, error } = await client().auth.signUp({
    email: normalizeEmail(form.email),
    password: form.password,
    options: { data: signUpMetadata(form), emailRedirectTo: authRedirectUrl() },
  });
  if (error) throw error;
  // Supabase Auth returns a obfuscated user with empty identities when a confirmed
  // account already exists for that email (and sends no new confirmation email).
  if (
    data.session === null &&
    Array.isArray(data.user?.identities) &&
    data.user.identities.length === 0
  ) {
    return { needsConfirmation: false, alreadyExists: true };
  }
  return { needsConfirmation: data.session === null };
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await client().auth.signInWithPassword({
    email: normalizeEmail(email),
    password,
  });
  if (error) throw error;
}

export async function resendConfirmation(email: string): Promise<void> {
  const { error } = await client().auth.resend({
    type: 'signup',
    email: normalizeEmail(email),
    options: { emailRedirectTo: authRedirectUrl() },
  });
  if (error) throw error;
}

/** 6-digit code from the confirmation or recovery email. */
export async function verifyEmailCode(
  email: string,
  token: string,
  type: 'email' | 'recovery',
): Promise<void> {
  const { error } = await client().auth.verifyOtp({
    email: normalizeEmail(email),
    token: token.trim(),
    type,
  });
  if (error) throw error;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await client().auth.resetPasswordForEmail(normalizeEmail(email), {
    redirectTo: authRedirectUrl(),
  });
  if (error) throw error;
}

export async function exchangeCode(code: string): Promise<void> {
  const { error } = await client().auth.exchangeCodeForSession(code);
  if (error) throw error;
}

export async function verifyTokenHash(
  tokenHash: string,
  type: 'signup' | 'email' | 'recovery' | 'email_change',
): Promise<void> {
  const { error } = await client().auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) throw error;
}

export async function updatePassword(password: string): Promise<void> {
  const { error } = await client().auth.updateUser({ password });
  if (error) throw error;
}

/** Permanently deletes the signed-in account (public.delete_my_account), then signs out locally. */
export async function deleteMyAccount(): Promise<void> {
  const c = client();
  const { error } = await c.rpc('delete_my_account');
  if (error) throw error;
  const { error: signOutError } = await c.auth.signOut({ scope: 'local' });
  if (signOutError) throw signOutError;
}
