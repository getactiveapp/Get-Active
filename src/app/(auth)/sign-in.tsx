import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Input, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage, isEmailShaped, signIn } from '@/features/auth';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { isAuthError } from '@supabase/supabase-js';
import { useTheme } from '@/theme';

export default function SignInScreen() {
  const { spacing } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    setError(null);
    setUnconfirmed(false);
    if (!isEmailShaped(email) || password.length === 0) {
      setError('Enter your email and password.');
      return;
    }
    setSubmitting(true);
    try {
      await signIn(email, password);
      // The session listener routes to the app or the account status screen.
    } catch (e) {
      logger.warn('Sign-in failed', e);
      setUnconfirmed(isAuthError(e) && e.code === 'email_not_confirmed');
      setError(authErrorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen maxWidth="narrow" keyboardAware>
      <View style={{ gap: spacing.xs }}>
        <Text variant="title">Sign in</Text>
        <Text color="textMuted">Welcome back.</Text>
      </View>
      {!supabase ? (
        <Notice
          tone="error"
          title="Backend not configured"
          message="Sign-in isn’t available in this build."
        />
      ) : null}
      <Input
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <Input
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        onSubmitEditing={() => void submit()}
      />
      {error ? <Notice tone="error" message={error} /> : null}
      {unconfirmed ? (
        <Button
          label="Enter confirmation code"
          variant="outline"
          onPress={() =>
            router.push({ pathname: '/verify-email', params: { email: email.trim() } })
          }
        />
      ) : null}
      <Button
        label="Sign in"
        loading={submitting}
        disabled={!supabase}
        onPress={() => void submit()}
      />
      <Button
        label="Forgot password?"
        variant="ghost"
        onPress={() =>
          router.push({ pathname: '/forgot-password', params: { email: email.trim() } })
        }
      />
      <Button
        label="New here? Create an account"
        variant="ghost"
        onPress={() => router.replace('/sign-up')}
      />
    </Screen>
  );
}
