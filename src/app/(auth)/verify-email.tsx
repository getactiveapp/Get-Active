import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Input, Notice, Screen, Text } from '@/components/ui';
import {
  RESEND_COOLDOWN_SECONDS,
  authErrorMessage,
  isEmailShaped,
  resendConfirmation,
  verifyEmailCode,
} from '@/features/auth';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

export default function VerifyEmailScreen() {
  const { spacing } = useTheme();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(params.email ? RESEND_COOLDOWN_SECONDS : 0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function verify() {
    setError(null);
    setInfo(null);
    if (!isEmailShaped(email) || !/^\d{6,10}$/.test(code.trim())) {
      setError('Enter your email and the code from the confirmation email.');
      return;
    }
    setVerifying(true);
    try {
      await verifyEmailCode(email, code, 'email');
      // Signed in: the root layout moves on to the app or account status.
    } catch (e) {
      logger.warn('Email code verification failed', e);
      setError(authErrorMessage(e));
    } finally {
      setVerifying(false);
    }
  }

  async function resend() {
    setError(null);
    setInfo(null);
    if (!isEmailShaped(email)) {
      setError('Enter the email you signed up with.');
      return;
    }
    setResending(true);
    try {
      await resendConfirmation(email);
      setInfo('We sent a new confirmation email.');
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (e) {
      logger.warn('Resend confirmation failed', e);
      setError(authErrorMessage(e));
    } finally {
      setResending(false);
    }
  }

  return (
    <Screen maxWidth="narrow" keyboardAware>
      <View style={{ gap: spacing.xs }}>
        <Text variant="title">Confirm your email</Text>
        <Text color="textMuted">
          We sent a confirmation email{params.email ? ` to ${params.email}` : ''}. Tap the link on
          this phone, or enter the code from the email below.
        </Text>
      </View>
      {!params.email ? (
        <Input
          label="Email"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
        />
      ) : null}
      <Input
        label="Confirmation code"
        value={code}
        onChangeText={setCode}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={10}
      />
      {error ? <Notice tone="error" message={error} /> : null}
      {info ? <Notice tone="success" message={info} /> : null}
      <Button label="Confirm email" loading={verifying} onPress={() => void verify()} />
      {cooldown > 0 ? (
        <Text variant="caption" color="textMuted" align="center">
          Resend email in {cooldown}s
        </Text>
      ) : (
        <Button
          label="Resend email"
          variant="outline"
          loading={resending}
          onPress={() => void resend()}
        />
      )}
      <Text variant="caption" color="textMuted">
        No email? Check spam. If you already have an account with this address, sign in instead.
      </Text>
    </Screen>
  );
}
