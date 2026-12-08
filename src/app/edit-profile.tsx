import { router } from 'expo-router';
import { useState } from 'react';

import { ProfilePhotoEditor } from '@/components/profile-photo-editor';
import { Button, Input, LoadingState, Notice, Screen } from '@/components/ui';
import {
  MAJOR_MAX,
  profileFormFrom,
  profileUpdate,
  useMyProfile,
  showsMajor,
  validateProfileForm,
  type ProfileForm,
  type ProfileFormErrors,
} from '@/features/profile';
import { logger } from '@/lib/logger';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

function EditProfileForm({ profile, onSaved }: { profile: Profile; onSaved: () => void }) {
  const [form, setForm] = useState<ProfileForm>(() => profileFormFrom(profile));
  const [errors, setErrors] = useState<ProfileFormErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof ProfileForm) => (value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  async function save() {
    const found = validateProfileForm(form, profile.account_type);
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0 || !supabase) return;
    setSaving(true);
    const { error: saveError } = await supabase
      .from('profiles')
      .update(profileUpdate(form, profile.account_type))
      .eq('id', profile.id);
    setSaving(false);
    if (saveError) {
      logger.warn('Profile update failed', saveError);
      if (saveError.code === '23505') setErrors({ username: 'That username is taken.' });
      else setError(saveError.message || 'We couldn’t save your profile. Try again.');
      return;
    }
    onSaved();
    router.back();
  }

  const showJobTitle = profile.account_type === 'faculty' || profile.account_type === 'staff';
  const showGradYear = ['student', 'active_member', 'alumni', 'active_alum'].includes(
    profile.account_type,
  );
  return (
    <Screen keyboardAware edges={['left', 'right']}>
      <ProfilePhotoEditor profile={profile} onChanged={onSaved} />
      <Input
        label="Name"
        value={form.displayName}
        onChangeText={set('displayName')}
        error={errors.displayName}
      />
      <Input
        label="Username (optional)"
        value={form.username}
        onChangeText={set('username')}
        autoCapitalize="none"
        autoCorrect={false}
        error={errors.username}
      />
      <Input
        label="Bio"
        value={form.bio}
        onChangeText={set('bio')}
        multiline
        maxLength={500}
        error={errors.bio}
        hint={`${form.bio.length}/500`}
      />
      {showJobTitle ? (
        <Input
          label="Job title"
          value={form.jobTitle}
          onChangeText={set('jobTitle')}
          error={errors.jobTitle}
        />
      ) : null}
      {showsMajor(profile.account_type) ? (
        <Input
          label="Major or program (optional)"
          value={form.major}
          onChangeText={set('major')}
          maxLength={MAJOR_MAX}
          placeholder="Computer Science"
          error={errors.major}
        />
      ) : null}
      {showGradYear ? (
        <Input
          label="Graduation year"
          value={form.graduationYear}
          onChangeText={set('graduationYear')}
          keyboardType="number-pad"
          maxLength={4}
          error={errors.graduationYear}
        />
      ) : null}
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Save" loading={saving} onPress={() => void save()} />
    </Screen>
  );
}

export default function EditProfileScreen() {
  const profile = useMyProfile();
  if (profile.status !== 'ready') return <LoadingState message="Loading your profile…" />;
  return <EditProfileForm profile={profile.profile} onSaved={profile.reload} />;
}
