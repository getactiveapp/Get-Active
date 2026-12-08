import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { OrgLogo } from '@/components/org-logo';
import { Button, Input, Notice, Text } from '@/components/ui';
import {
  ORGANIZATION_CATEGORIES,
  ORGANIZATION_LIMITS,
  organizationContactFields,
  organizationFields,
  validateOrganizationForm,
  type OrganizationContactFields,
  type OrganizationFields,
  type OrganizationFormErrors,
  type OrganizationFormValues,
} from '@/features/organizations';
import { PhotoPermissionError, pickPhoto } from '@/features/profile';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import type { Organization } from '@/types/database';

export interface OrganizationFormSubmit {
  fields: OrganizationFields;
  contact: OrganizationContactFields;
  logoUri: string | null;
  removeLogo: boolean;
}

export interface OrganizationFormProps {
  initial: OrganizationFormValues;
  existing?: Organization;
  saving: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (submit: OrganizationFormSubmit) => void;
}

export function OrganizationForm({
  initial,
  existing,
  saving,
  error,
  submitLabel,
  onSubmit,
}: OrganizationFormProps) {
  const { spacing } = useTheme();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<OrganizationFormErrors>({});
  const [logoUri, setLogoUri] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const set = <K extends keyof OrganizationFormValues>(key: K, value: OrganizationFormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  async function chooseLogo() {
    setLogoError(null);
    try {
      const uri = await pickPhoto('library', [1, 1]);
      if (uri) {
        setLogoUri(uri);
        setRemoveLogo(false);
      }
    } catch (e) {
      logger.warn('Choosing a logo failed', e);
      setLogoError(e instanceof PhotoPermissionError ? e.message : 'We couldn’t open your photos.');
    }
  }

  function submit() {
    const result = validateOrganizationForm(values);
    setErrors(result);
    if (Object.keys(result).length === 0) {
      onSubmit({
        fields: organizationFields(values),
        contact: organizationContactFields(values),
        logoUri,
        removeLogo,
      });
    }
  }

  const hasLogo = Boolean(logoUri) || (Boolean(existing?.logo_path) && !removeLogo);
  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <OrgLogo
          path={removeLogo ? null : (existing?.logo_path ?? null)}
          localUri={logoUri}
          name={values.name || 'Organization'}
          size={80}
        />
        <View style={{ flex: 1, gap: spacing.xs }}>
          <Button
            label={hasLogo ? 'Change logo' : 'Add logo'}
            variant="outline"
            size="md"
            onPress={() => void chooseLogo()}
          />
          {hasLogo ? (
            <Button
              label="Remove logo"
              variant="ghost"
              size="md"
              onPress={() => {
                setLogoUri(null);
                setRemoveLogo(Boolean(existing?.logo_path));
              }}
            />
          ) : null}
        </View>
      </View>
      {logoError ? <Notice tone="error" message={logoError} /> : null}

      <Input
        label="Name"
        value={values.name}
        onChangeText={(t) => set('name', t)}
        maxLength={ORGANIZATION_LIMITS.name}
        error={errors.name}
        placeholder="e.g. Marauder Step Team"
      />
      <View style={{ gap: spacing.xs }}>
        <Text variant="label">Category</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {ORGANIZATION_CATEGORIES.map((c) => (
            <Chip
              key={c.value}
              role="radio"
              label={c.label}
              selected={values.category === c.value}
              onPress={() => set('category', c.value)}
            />
          ))}
        </View>
        {errors.category ? (
          <Text variant="caption" color="danger">
            {errors.category}
          </Text>
        ) : null}
      </View>
      <Input
        label="About"
        value={values.description}
        onChangeText={(t) => set('description', t)}
        multiline
        maxLength={ORGANIZATION_LIMITS.description}
        style={{ minHeight: 120, textAlignVertical: 'top', paddingTop: spacing.sm }}
        error={errors.description}
        hint="What you do, who it’s for, when you meet."
      />
      <Text variant="subheading">Contact</Text>
      <Text color="textMuted" variant="caption">
        A University Admin reviews contact details before they appear on your organization’s page.
        Until then, only you, your officers and admins see them. Only add official contact details
        you’re allowed to share.
      </Text>
      <Input
        label="Email (optional)"
        value={values.contactEmail}
        onChangeText={(t) => set('contactEmail', t)}
        autoCapitalize="none"
        keyboardType="email-address"
        error={errors.contactEmail}
      />
      <Input
        label="Phone (optional)"
        value={values.contactPhone}
        onChangeText={(t) => set('contactPhone', t)}
        keyboardType="phone-pad"
        error={errors.contactPhone}
      />
      <Input
        label="Website (optional)"
        value={values.websiteUrl}
        onChangeText={(t) => set('websiteUrl', t)}
        autoCapitalize="none"
        keyboardType="url"
        placeholder="https://"
        error={errors.websiteUrl}
      />
      <Input
        label="Instagram (optional)"
        value={values.instagram}
        onChangeText={(t) => set('instagram', t)}
        autoCapitalize="none"
        placeholder="@handle"
        error={errors.instagram}
      />
      {Object.keys(errors).length ? (
        <Notice tone="error" message="Check the highlighted fields." />
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label={submitLabel} loading={saving} onPress={submit} />
    </View>
  );
}
