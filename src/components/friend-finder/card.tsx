import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { type ComponentProps, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { initials } from '@/components/avatar';
import { Text } from '@/components/ui';
import { avatarUrl } from '@/features/profile';
import { cardChips, type FriendFinderCandidate } from '@/features/social';
import { logger } from '@/lib/logger';
import { palette, useTheme, useResponsive } from '@/theme';
import { cachedImageSource } from '@/lib/signed-url';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Signed URL for a private avatar (same-university only, enforced by storage RLS). */
export function useAvatarUrl(path: string | null): string | null {
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    avatarUrl(path)
      .then((url) => {
        if (!cancelled) setLoaded({ path, url });
      })
      .catch((e: unknown) => logger.warn('Profile photo unavailable', e));
    return () => {
      cancelled = true;
    };
  }, [path]);
  return path && loaded?.path === path ? loaded.url : null;
}

/** Full-bleed photo, or a clean initials card when someone hasn't added one. */
export function CandidatePhoto({ path, name }: { path: string | null; name: string }) {
  const url = useAvatarUrl(path);
  const { isCompact } = useResponsive();
  const circle = isCompact ? 96 : 132;
  if (url)
    return (
      <Image
        source={cachedImageSource(url)}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        contentFit="cover"
        transition={150}
        accessibilityLabel={`${name}’s photo`}
      />
    );
  return (
    <LinearGradient
      colors={[palette.neutral[700], palette.neutral[900]]}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: 'center',
        paddingTop: '22%',
      }}
    >
      <View
        style={{
          width: circle,
          height: circle,
          borderRadius: circle / 2,
          backgroundColor: palette.red[550],
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          style={{
            color: palette.neutral[0],
            fontSize: isCompact ? 38 : 52,
            lineHeight: isCompact ? 46 : 62,
            fontWeight: '800',
          }}
        >
          {initials(name)}
        </Text>
      </View>
    </LinearGradient>
  );
}

export function VerifiedBadge({
  size = 20,
  onPhoto = false,
}: {
  size?: number;
  onPhoto?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Ionicons
      name="checkmark-circle"
      size={size}
      color={onPhoto ? palette.red[400] : colors.brand}
      accessibilityLabel="Verified member"
    />
  );
}

/** `onPhoto`: sits on the dark photo gradient, so it stays light in both modes. */
export function CardLine({
  icon,
  text,
  onPhoto = false,
}: {
  icon: IconName;
  text: string;
  onPhoto?: boolean;
}) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
      <Ionicons
        name={icon}
        size={16}
        color={onPhoto ? palette.neutral[200] : colors.textSecondary}
      />
      <Text
        numberOfLines={1}
        style={{ color: onPhoto ? palette.neutral[100] : colors.text, flexShrink: 1 }}
      >
        {text}
      </Text>
    </View>
  );
}

export function InterestPill({
  label,
  tone,
  icon,
  onPhoto = false,
}: {
  label: string;
  tone: 'shared' | 'plain' | 'event';
  icon?: IconName;
  /** On the dark photo gradient: keeps the light-on-dark pill in both modes. */
  onPhoto?: boolean;
}) {
  const { colors, spacing, radius } = useTheme();
  const bg =
    tone === 'event'
      ? colors.primary
      : tone === 'shared'
        ? onPhoto
          ? 'rgba(201, 54, 48, 0.25)'
          : colors.brandSoft
        : onPhoto
          ? 'rgba(255, 255, 255, 0.16)'
          : colors.surfaceAlt;
  const fg = tone === 'event' ? colors.onPrimary : onPhoto ? palette.neutral[0] : colors.text;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: spacing.md,
        paddingVertical: 6,
        borderRadius: radius.pill,
        backgroundColor: bg,
        borderWidth: tone === 'shared' ? 1 : 0,
        borderColor: onPhoto ? palette.red[400] : colors.brand,
        maxWidth: '100%',
      }}
    >
      {icon ? <Ionicons name={icon} size={13} color={fg} /> : null}
      <Text variant="label" numberOfLines={1} style={{ color: fg, flexShrink: 1 }}>
        {label}
      </Text>
    </View>
  );
}

export function majorLine(c: Pick<FriendFinderCandidate, 'major' | 'class_year'>): string | null {
  const parts = [c.major?.trim() || null, c.class_year ? `Class of ${c.class_year}` : null];
  const text = parts.filter(Boolean).join(' · ');
  return text || null;
}

/** The big Discover card. Text sits on a dark gradient so it reads on any photo. */
export function CandidateCard({
  candidate,
  onViewProfile,
  onMore,
}: {
  candidate: FriendFinderCandidate;
  onViewProfile: () => void;
  onMore: () => void;
}) {
  const { spacing, radius } = useTheme();
  const { chips, overflow } = cardChips(candidate.interests, candidate.shared_interests);
  const major = majorLine(candidate);
  const event = candidate.shared_events[0];
  return (
    <View
      style={{
        flex: 1,
        borderRadius: radius.xl,
        overflow: 'hidden',
        backgroundColor: palette.neutral[800],
      }}
    >
      <CandidatePhoto path={candidate.avatar_path} name={candidate.display_name} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More options for ${candidate.display_name}`}
        onPress={onMore}
        hitSlop={8}
        style={{
          position: 'absolute',
          top: spacing.md,
          right: spacing.md,
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: 'rgba(0,0,0,0.45)',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name="ellipsis-horizontal" size={20} color={palette.neutral[0]} />
      </Pressable>
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.65)', 'rgba(0,0,0,0.95)']}
        locations={[0, 0.35, 1]}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.xxxl * 2,
          paddingBottom: spacing.lg,
          gap: spacing.sm,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
          <Text
            variant="heading"
            numberOfLines={1}
            style={{ color: palette.neutral[0], fontSize: 28, lineHeight: 34, flexShrink: 1 }}
          >
            {candidate.display_name}
          </Text>
          {candidate.verified ? <VerifiedBadge size={22} onPhoto /> : null}
        </View>
        <View style={{ gap: spacing.xxs }}>
          {major ? <CardLine onPhoto icon="book-outline" text={major} /> : null}
          <CardLine onPhoto icon="school-outline" text={candidate.university_name} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {event ? (
            <InterestPill onPhoto tone="event" icon="calendar" label={`Going to ${event}`} />
          ) : null}
          {chips.map((c) => (
            <InterestPill
              onPhoto
              key={c.label}
              label={c.label}
              tone={c.shared ? 'shared' : 'plain'}
            />
          ))}
          {overflow ? <InterestPill onPhoto label={`+${overflow}`} tone="plain" /> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${candidate.display_name}’s profile`}
          onPress={onViewProfile}
          hitSlop={8}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}
        >
          <Text variant="label" style={{ color: palette.neutral[0] }}>
            View Profile
          </Text>
          <Ionicons name="chevron-down" size={16} color={palette.neutral[0]} />
        </Pressable>
      </LinearGradient>
    </View>
  );
}
