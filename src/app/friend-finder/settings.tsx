import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Toggle } from '@/components/toggle';
import { Button, ErrorState, Input, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { useCampus } from '@/features/events';
import {
  FRIEND_FINDER_INTRO_MAX,
  type FriendFinderSettings,
  loadFriendFinderSettings,
  saveFriendFinderSettings,
} from '@/features/social';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

/** Spec §24 privacy controls: Friend Finder is off until you turn it on. */
export default function FriendFinderSettingsScreen() {
  const campus = useCampus();
  const userId = campus.profile?.id ?? null;
  const settings = useQuery(
    userId ? `ff-settings:${userId}` : null,
    () => loadFriendFinderSettings(userId ?? ''),
    'We couldn’t load your Friend Finder settings.',
  );
  if (campus.loading || settings.status === 'idle' || settings.status === 'loading')
    return <LoadingState />;
  if (settings.status === 'error')
    return (
      <ErrorState
        message={settings.message}
        retry={{ label: 'Try again', onPress: settings.reload }}
      />
    );
  return (
    <SettingsForm
      initial={settings.data}
      me={{ userId: userId ?? '', universityId: campus.profile?.university_id ?? '' }}
    />
  );
}

function SettingsForm({
  initial,
  me,
}: {
  initial: FriendFinderSettings | null;
  me: { userId: string; universityId: string };
}) {
  const { spacing } = useTheme();
  const [discoverable, setDiscoverable] = useState(initial?.discoverable ?? true);
  const [showYear, setShowYear] = useState(initial?.show_class_year ?? true);
  const [showEvents, setShowEvents] = useState(initial?.show_shared_events ?? false);
  const [intro, setIntro] = useState(initial?.intro ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await saveFriendFinderSettings(
        {
          discoverable,
          show_class_year: showYear,
          show_shared_events: showEvents,
          intro,
        },
        me,
      );
      router.back();
    } catch (e) {
      logger.warn('Saving Friend Finder settings failed', e);
      setError(authErrorMessage(e));
      setSaving(false);
    }
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Text color="textMuted">
        Friend Finder matches you with classmates at your university who share your interests. Only
        people who also turned it on can see you. Get Active never shows your email, phone or
        location, and there are no followers or follower counts.
      </Text>
      <View style={{ gap: spacing.md }}>
        <Toggle
          label="Show me in Friend Finder"
          value={discoverable}
          onValueChange={setDiscoverable}
        />
        <Toggle label="Show my class year" value={showYear} onValueChange={setShowYear} />
        <Toggle
          label="Show events we’re both going to"
          value={showEvents}
          onValueChange={setShowEvents}
          accessibilityHint="Only events the other person is also going to, and only if they turn this on too"
        />
      </View>
      <Input
        label="Short intro (optional)"
        value={intro}
        onChangeText={setIntro}
        maxLength={FRIEND_FINDER_INTRO_MAX}
        placeholder="Bass player, always down for pickup ball"
        hint={`${intro.trim().length}/${FRIEND_FINDER_INTRO_MAX}`}
      />
      <Text variant="caption" color="textMuted">
        Turning Friend Finder off hides you right away. Your connections stay until you remove them.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Save" loading={saving} onPress={() => void save()} />
    </Screen>
  );
}
