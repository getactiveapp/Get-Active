import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Input, Notice, Screen, Text } from '@/components/ui';
import {
  PASSWORD_MIN_LENGTH,
  authErrorMessage,
  passwordProblem,
  updatePassword,
  useSession,
} from '@/features/auth';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

/** Set a new password after a recovery link/code, or change it from Profile. */
export default function UpdatePasswordScreen() {
  const { spacing } = useTheme();
  const { recovery, finishRecovery, signOut } = useSession();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    if (password !== confirm) return setError('Passwords don’t match.');
    setBusy(true);
    try {
      await updatePassword(password);
      setDone(true);
      setPassword('');
      setConfirm('');
      if (recovery) finishRecovery();
      else if (router.canGoBack()) router.back();
    } catch (e) {
      logger.warn('Password update failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen keyboardAware edges={recovery ? undefined : ['left', 'right']}>
      <View style={{ gap: spacing.xs }}>
        <Text variant="title">{recovery ? 'Set a new password' : 'Change password'}</Text>
        <Text color="textMuted">
          At least {PASSWORD_MIN_LENGTH} characters with uppercase, lowercase and a number.
        </Text>
      </View>
      <Input
        label="New password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <Input
        label="Confirm new password"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      {error ? <Notice tone="error" message={error} /> : null}
      {done ? <Notice tone="success" message="Password updated." /> : null}
      <Button label="Save password" loading={busy} onPress={() => void submit()} />
      {recovery ? (
        <Button label="Cancel and sign out" variant="ghost" onPress={() => void signOut()} />
      ) : null}
    </Screen>
  );
}
