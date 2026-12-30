import { LegalLinks } from '@/features/legal';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import {
  Button,
  ChoiceList,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  ACCOUNT_TYPE_DESCRIPTIONS,
  PASSWORD_MIN_LENGTH,
  SIGN_UP_ACCOUNT_TYPES,
  authErrorMessage,
  checkSignUpEmail,
  emailRuleHint,
  loadSignUpOptions,
  signUp,
  validateSignUp,
  type SignUpAccountType,
  type SignUpErrors,
  type SignUpForm,
} from '@/features/auth';
import { ACCOUNT_TYPE_LABELS } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const EMPTY: Omit<SignUpForm, 'accountType' | 'universityId'> = {
  displayName: '',
  email: '',
  password: '',
  confirmPassword: '',
  jobTitle: '',
  graduationYear: '',
};

export default function SignUpScreen() {
  const { spacing } = useTheme();
  const options = useQuery(
    supabase ? 'sign-up-options' : null,
    loadSignUpOptions,
    'We couldn’t load universities. Check your connection and try again.',
  );
  const [accountType, setAccountType] = useState<SignUpAccountType | null>(null);
  const [chosenUniversity, setChosenUniversity] = useState<string | null>(null);
  const [fields, setFields] = useState(EMPTY);
  const [errors, setErrors] = useState<SignUpErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!supabase) {
    return (
      <Screen maxWidth="narrow">
        <Notice
          tone="error"
          title="Backend not configured"
          message="Accounts can’t be created in this build."
        />
      </Screen>
    );
  }
  if (options.status === 'idle' || options.status === 'loading') {
    return <LoadingState message="Loading universities…" />;
  }
  if (options.status === 'error') {
    return (
      <ErrorState
        message={options.message}
        retry={{ label: 'Try again', onPress: options.reload }}
      />
    );
  }

  const { universities, rules } = options.data;
  // With one launch university it is pre-selected; more appear as they launch.
  const universityId =
    chosenUniversity ?? (universities.length === 1 ? (universities[0]?.id ?? null) : null);
  const universityRules = rules.filter((r) => r.university_id === universityId);

  const set = (key: keyof typeof EMPTY) => (value: string) =>
    setFields((prev) => ({ ...prev, [key]: value }));

  async function submit() {
    if (!accountType) return;
    const form: SignUpForm = { ...fields, accountType, universityId };
    const found = validateSignUp(form, rules);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;

    setSubmitting(true);
    try {
      if (!(await checkSignUpEmail(form))) {
        setErrors({ email: 'That email can’t be used for this account type at this university.' });
        return;
      }
      const result = await signUp(form);
      if (result.alreadyExists) {
        setFormError(
          'An account with that email already exists. Try signing in or resetting your password instead.',
        );
        return;
      }
      if (result.needsConfirmation) {
        router.replace({ pathname: '/verify-email', params: { email: form.email.trim() } });
      }
      // Otherwise Auth returned a session and the root layout routes onward.
    } catch (error) {
      logger.error('Sign-up failed', error);
      setFormError(authErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  if (!accountType) {
    return (
      <Screen maxWidth="narrow">
        <Text variant="title">Create your account</Text>
        <ChoiceList
          label="I am a…"
          value={null}
          onChange={setAccountType}
          choices={SIGN_UP_ACCOUNT_TYPES.map((t) => ({
            value: t,
            label: ACCOUNT_TYPE_LABELS[t],
            description: ACCOUNT_TYPE_DESCRIPTIONS[t],
          }))}
        />
        <Notice
          title="Active Member or Active Alum?"
          message="Join as a Student (or Alumni) first. Active Member is an application reviewed by your university; Active Alum is a paid upgrade for verified Alumni that opens with subscriptions."
        />
      </Screen>
    );
  }

  const needsJobTitle = accountType === 'faculty' || accountType === 'staff';
  return (
    <Screen maxWidth="narrow" keyboardAware>
      <View style={{ gap: spacing.xs }}>
        <Text variant="title">{ACCOUNT_TYPE_LABELS[accountType]} account</Text>
        <Text color="textMuted">{ACCOUNT_TYPE_DESCRIPTIONS[accountType]}</Text>
      </View>
      <Button
        label="Change account type"
        variant="ghost"
        fullWidth={false}
        onPress={() => {
          setAccountType(null);
          setErrors({});
          setFormError(null);
        }}
      />

      {universities.length > 1 ? (
        <ChoiceList
          label="University"
          value={universityId}
          onChange={setChosenUniversity}
          error={errors.universityId}
          choices={universities.map((u) => ({
            value: u.id,
            label: u.name,
            description: [u.city, u.state].filter(Boolean).join(', '),
          }))}
        />
      ) : universities[0] ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">University</Text>
          <Text variant="bodyStrong">{universities[0].name}</Text>
        </View>
      ) : (
        <Notice tone="error" message="No universities are open for sign-up yet." />
      )}

      <Input
        label="Full name"
        value={fields.displayName}
        onChangeText={set('displayName')}
        autoComplete="name"
        textContentType="name"
        error={errors.displayName}
      />
      <Input
        label="Email"
        value={fields.email}
        onChangeText={set('email')}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        hint={emailRuleHint(accountType, universityRules)}
        error={errors.email}
      />
      {needsJobTitle ? (
        <Input
          label="Job title"
          value={fields.jobTitle}
          onChangeText={set('jobTitle')}
          autoComplete="organization-title"
          textContentType="jobTitle"
          error={errors.jobTitle}
        />
      ) : null}
      {accountType === 'alumni' || accountType === 'student' ? (
        <Input
          label={
            accountType === 'alumni' ? 'Graduation year' : 'Expected graduation year (optional)'
          }
          value={fields.graduationYear}
          onChangeText={set('graduationYear')}
          keyboardType="number-pad"
          maxLength={4}
          error={errors.graduationYear}
        />
      ) : null}
      <Input
        label="Password"
        value={fields.password}
        onChangeText={set('password')}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        hint={`At least ${PASSWORD_MIN_LENGTH} characters with uppercase, lowercase and a number.`}
        error={errors.password}
      />
      <Input
        label="Confirm password"
        value={fields.confirmPassword}
        onChangeText={set('confirmPassword')}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        error={errors.confirmPassword}
      />

      {formError ? <Notice tone="error" message={formError} /> : null}
      <Text variant="caption" color="textMuted">
        By creating an account you agree to the Terms of Use and acknowledge the Privacy Policy.
      </Text>
      <LegalLinks />
      <Button label="Create account" loading={submitting} onPress={() => void submit()} />
      <Button
        label="Already have an account? Sign in"
        variant="ghost"
        onPress={() => router.replace('/sign-in')}
      />
    </Screen>
  );
}
