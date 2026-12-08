import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { Button, Text } from '@/components/ui';
import type { FriendFinderCandidate } from '@/features/social';
import { palette, useTheme } from '@/theme';

import { CardLine, InterestPill, majorLine, VerifiedBadge } from './card';

/** "View Profile": everything Friend Finder shows about a person, plus report and block. */
export function ProfileSheet({
  candidate,
  onClose,
  onLike,
  onPass,
  onReport,
  onBlock,
}: {
  candidate: FriendFinderCandidate | null;
  onClose: () => void;
  onLike: () => void;
  onPass: () => void;
  onReport: () => void;
  onBlock: () => void;
}) {
  const { spacing, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const c = candidate;
  const shared = new Set(c?.shared_interests ?? []);
  return (
    <Modal visible={c !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close profile"
        onPress={onClose}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' }}
      />
      {c ? (
        <View
          accessibilityViewIsModal
          style={{
            maxHeight: '85%',
            backgroundColor: palette.neutral[900],
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            paddingBottom: insets.bottom + spacing.md,
          }}
        >
          <View
            style={{
              alignSelf: 'center',
              width: 40,
              height: 4,
              borderRadius: 2,
              backgroundColor: palette.neutral[600],
              marginTop: spacing.sm,
            }}
          />
          <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <Avatar path={c.avatar_path} name={c.display_name} size={72} />
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                  <Text variant="heading" style={{ color: palette.neutral[0], flexShrink: 1 }}>
                    {c.display_name}
                  </Text>
                  {c.verified ? <VerifiedBadge /> : null}
                </View>
                {majorLine(c) ? <CardLine icon="book-outline" text={majorLine(c) ?? ''} /> : null}
                <CardLine icon="school-outline" text={c.university_name} />
              </View>
            </View>
            {c.intro ? <Text style={{ color: palette.neutral[100] }}>{c.intro}</Text> : null}
            {c.ask_me_about ? (
              <View
                style={{
                  padding: spacing.md,
                  borderRadius: radius.lg,
                  backgroundColor: palette.neutral[800],
                  borderLeftWidth: 3,
                  borderLeftColor: palette.red[500],
                  gap: 2,
                }}
              >
                <Text variant="overline" style={{ color: palette.red[300] }}>
                  Ask me about…
                </Text>
                <Text variant="bodyStrong" style={{ color: palette.neutral[0] }}>
                  {c.ask_me_about}
                </Text>
              </View>
            ) : null}
            {c.shared_events.length ? (
              <View style={{ gap: spacing.sm }}>
                <Text variant="label" style={{ color: palette.neutral[300] }}>
                  You’re both going to
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                  {c.shared_events.map((e) => (
                    <InterestPill key={e} tone="event" icon="calendar" label={e} />
                  ))}
                </View>
              </View>
            ) : null}
            {c.interests.length ? (
              <View style={{ gap: spacing.sm }}>
                <Text variant="label" style={{ color: palette.neutral[300] }}>
                  Interests{shared.size ? ` · ${shared.size} in common` : ''}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                  {c.interests.map((i) => (
                    <InterestPill key={i} label={i} tone={shared.has(i) ? 'shared' : 'plain'} />
                  ))}
                </View>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <View style={{ flex: 1 }}>
                <Button label="Pass" variant="outline" onPress={onPass} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label="Like" onPress={onLike} />
              </View>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: spacing.xl }}>
              <Pressable accessibilityRole="button" onPress={onReport} hitSlop={8}>
                <Text variant="label" style={{ color: palette.neutral[400] }}>
                  Report
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={onBlock} hitSlop={8}>
                <Text variant="label" style={{ color: palette.neutral[400] }}>
                  Block
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      ) : null}
    </Modal>
  );
}

/** Mutual like → the private connection exists. No chat (spec §26); meet up at an event instead. */
export function MatchModal({
  match,
  me,
  onClose,
}: {
  match: FriendFinderCandidate | null;
  me: { name: string; avatarPath: string | null };
  onClose: () => void;
}) {
  const { spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const event = match?.shared_events[0];
  return (
    <Modal visible={match !== null} animationType="fade" onRequestClose={onClose}>
      {match ? (
        <View
          style={{
            flex: 1,
            backgroundColor: palette.neutral[950],
            paddingTop: insets.top + spacing.xxl,
            paddingBottom: insets.bottom + spacing.lg,
            paddingHorizontal: spacing.xl,
            justifyContent: 'space-between',
          }}
        >
          <View style={{ alignItems: 'center', gap: spacing.lg }}>
            <Ionicons name="heart" size={40} color={palette.green[500]} />
            <Text variant="display" align="center" style={{ color: palette.neutral[0] }}>
              It’s a match
            </Text>
            <Text align="center" style={{ color: palette.neutral[300] }}>
              You and {match.display_name} both want to connect. You’re now connected; only the two
              of you can see it.
            </Text>
            <View style={{ flexDirection: 'row', marginTop: spacing.md }}>
              <View style={{ borderWidth: 3, borderColor: palette.neutral[950], borderRadius: 60 }}>
                <Avatar path={me.avatarPath} name={me.name} size={110} />
              </View>
              <View
                style={{
                  marginLeft: -24,
                  borderWidth: 3,
                  borderColor: palette.neutral[950],
                  borderRadius: 60,
                }}
              >
                <Avatar path={match.avatar_path} name={match.display_name} size={110} />
              </View>
            </View>
            {event ? (
              <InterestPill tone="event" icon="calendar" label={`Both going to ${event}`} />
            ) : null}
          </View>
          <View style={{ gap: spacing.md }}>
            <Text variant="label" align="center" style={{ color: palette.neutral[400] }}>
              {event
                ? `Say hi at ${event}, or invite them to something else.`
                : 'Get Active has no direct messages. Invite them to an event and meet up there.'}
            </Text>
            <Button
              label="Invite to an event"
              onPress={() => {
                onClose();
                router.push({
                  pathname: '/friend-finder/invite',
                  params: { userId: match.user_id, name: match.display_name },
                });
              }}
            />
            <Button label="Keep discovering" variant="outline" onPress={onClose} />
          </View>
        </View>
      ) : null}
    </Modal>
  );
}
