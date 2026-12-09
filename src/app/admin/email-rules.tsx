import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  addEmailRule,
  deleteEmailRule,
  getUniversitySettings,
  type EmailRuleInput,
} from '@/features/admin';
import { authErrorMessage } from '@/features/auth';
import { useMyProfile } from '@/features/profile';
import { ACCOUNT_TYPE_LABELS, usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const TYPES: EmailRuleInput['accountType'][] = ['student', 'faculty', 'staff'];

/** Spec §15 "Manage university email rules". Writes are checked by RLS and the rule trigger. */
export default function EmailRulesScreen() {
  const { spacing } = useTheme();
  const permissions = usePermissions();
  const canEdit = permissions.permissions.has('university.manage_settings');
  const profile = useMyProfile();
  const universityId = profile.status === 'ready' ? profile.profile.university_id : null;
  const data = useQuery(
    universityId ? `email-rules:${universityId}` : null,
    () => getUniversitySettings(universityId ?? ''),
    'We couldn’t load the email rules.',
    { keepPrevious: true },
  );
  const [type, setType] = useState<EmailRuleInput['accountType']>('student');
  const [domain, setDomain] = useState('');
  const [suffix, setSuffix] = useState('');
  const [example, setExample] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  if (data.status === 'idle' || data.status === 'loading') return <LoadingState />;
  if (data.status === 'error')
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  const rules = data.data.emailRules;

  async function add() {
    setError(null);
    setSaved(null);
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain.trim()))
      return setError('Enter a domain like ung.edu.');
    if (!example.includes('@')) return setError('Enter an example address that fits the rule.');
    setBusy('add');
    try {
      await addEmailRule(universityId ?? '', {
        accountType: type,
        domain,
        suffix: suffix || null,
        example,
      });
      setDomain('');
      setSuffix('');
      setExample('');
      setSaved('Rule added. New sign-ups are checked against it right away.');
      data.reload();
    } catch (e) {
      logger.warn('Adding email rule failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    setError(null);
    setSaved(null);
    setBusy(id);
    try {
      await deleteEmailRule(id);
      setConfirmDelete(null);
      setSaved('Rule removed. Existing accounts are not affected.');
      data.reload();
    } catch (e) {
      logger.warn('Removing email rule failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload} keyboardAware>
      <Text color="textMuted">
        Only school emails that match a rule can sign up, and the rule decides which account types
        they can pick.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      {saved ? <Notice tone="success" message={saved} /> : null}
      {rules.length === 0 ? <EmptyState icon="mail-outline" title="No rules yet" /> : null}
      {rules.map((r) => (
        <Card key={r.id}>
          <View style={{ gap: spacing.xs }}>
            <View style={{ flexDirection: 'row', gap: spacing.xs, alignItems: 'center' }}>
              <Badge label={ACCOUNT_TYPE_LABELS[r.account_type]} tone="dark" />
              <Text variant="bodyStrong">
                {r.required_local_suffix ? `…${r.required_local_suffix}` : ''}@{r.domain}
              </Text>
            </View>
            <Text variant="caption" color="textMuted">
              Example: {r.example}
            </Text>
            {canEdit ? (
              confirmDelete === r.id ? (
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button
                    label="Remove rule"
                    variant="danger"
                    size="md"
                    fullWidth={false}
                    loading={busy === r.id}
                    onPress={() => void remove(r.id)}
                  />
                  <Button
                    label="Keep"
                    variant="ghost"
                    size="md"
                    fullWidth={false}
                    onPress={() => setConfirmDelete(null)}
                  />
                </View>
              ) : (
                <Button
                  label="Remove…"
                  variant="ghost"
                  size="md"
                  fullWidth={false}
                  onPress={() => setConfirmDelete(r.id)}
                />
              )
            ) : null}
          </View>
        </Card>
      ))}
      {canEdit ? (
        <Card>
          <View style={{ gap: spacing.md }}>
            <Text variant="subheading">Add a rule</Text>
            <View style={{ flexDirection: 'row', gap: spacing.xs }}>
              {TYPES.map((t) => (
                <Chip
                  key={t}
                  role="radio"
                  label={ACCOUNT_TYPE_LABELS[t]}
                  selected={t === type}
                  onPress={() => setType(t)}
                />
              ))}
            </View>
            <Input
              label="Email domain"
              placeholder="ung.edu"
              value={domain}
              onChangeText={setDomain}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Input
              label="Required ending before @ (optional)"
              hint="For example, students at some schools have addresses ending in a number pattern."
              value={suffix}
              onChangeText={setSuffix}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Input
              label="Example address"
              placeholder="jsmith@ung.edu"
              value={example}
              onChangeText={setExample}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
            />
            <Button label="Add rule" loading={busy === 'add'} onPress={() => void add()} />
          </View>
        </Card>
      ) : null}
    </Screen>
  );
}
