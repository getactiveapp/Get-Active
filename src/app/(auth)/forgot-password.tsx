import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Input, Notice, Screen, Text } from '@/components/ui';
import {
  authErrorMessage,
  isEmailShaped,
  requestPasswordReset,
  verifyEmailCode,
} from '@/features/auth';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

export default function ForgotPasswordScreen() {
  const { spacing } = useTheme();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    setError(null);
    if (!isEmailShaped(email)) {
      setError('Enter the email for your account.');
      return;
    }
    setBusy(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch (e) {
      logger.warn('Password reset request failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setError(null);
    if (!/^\d{6,10}$/.test(code.trim())) {
      setError('Enter the code from the reset email.');
      return;
    }
    setBusy(true);
    try {
      // Signs in with a PASSWORD_RECOVERY event → root shows "Set a new password".
      await verifyEmailCode(email, code, 'recovery');
    } catch (e) {
      logger.warn('Recovery code verification failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen maxWidth="narrow" keyboardAware>
      <View style={{ gap: spacing.xs }}>
        <Text variant="title">Reset your password</Text>
        <Text color="textMuted">
          {sent
            ? 'If an account exists for that email, we sent a reset link and code. Tap the link on this phone or enter the code.'
            : 'We’ll email you a link and a code to set a new password.'}
        </Text>
      </View>
      <Input
        label="Email"
        value={email}
        onChangeText={setEmail}
        editable={!sent}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      {sent ? (
        <Input
          label="Reset code"
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={10}
        />
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      {sent ? (
        <>
          <Button label="Continue" loading={busy} onPress={() => void verify()} />
          <Button label="Use a different email" variant="ghost" onPress={() => setSent(false)} />
        </>
      ) : (
        <Button label="Send reset email" loading={busy} onPress={() => void send()} />
      )}
    </Screen>
  );
}
