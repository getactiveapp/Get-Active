import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, PanResponder, Pressable, View } from 'react-native';

import { ActionSheet } from '@/components/action-sheet';
import { Button, EmptyState, LoadingState, Notice, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  blockMember,
  countPassedProfiles,
  type FriendFinderCandidate,
  type FriendFinderSettings,
  loadCandidates,
  loadFriendFinderSettings,
  resetPasses,
  swipe,
} from '@/features/social';
import { logger } from '@/lib/logger';
import { palette, useTheme, useResponsive } from '@/theme';

import { CandidateCard } from './card';
import { MatchModal, ProfileSheet } from './sheets';

const SWIPE_THRESHOLD = 110;
const BATCH = 10;

type Decision = 'like' | 'pass';

export interface DiscoverProps {
  me: { userId: string; universityId: string; name: string; avatarPath: string | null };
  refreshKey: number;
  /** Real count of people you haven't answered yet, for the "N new" pill. */
  onRemaining: (n: number) => void;
}

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; settings: FriendFinderSettings | null };

/**
 * Friend Finder "Discover": one person at a time. Swipe or tap X to pass, swipe or tap the heart
 * to like. Likes stay private; only a mutual like connects you.
 */
export function FriendFinderDiscover({ me, refreshKey, onRemaining }: DiscoverProps) {
  const { colors, scheme, spacing } = useTheme();
  const { width: windowWidth, isWide } = useResponsive();
  const width = isWide ? Math.min(windowWidth, 480) : windowWidth;
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [queue, setQueue] = useState<FriendFinderCandidate[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<FriendFinderCandidate | null>(null);
  const [menuFor, setMenuFor] = useState<FriendFinderCandidate | null>(null);
  const [match, setMatch] = useState<FriendFinderCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [position] = useState(() => new Animated.ValueXY());
  const seen = useRef(new Set<string>());
  // Stops the top-up after a failure or when the server has nothing new to add.
  const [stalled, setStalled] = useState(false);
  const [passedCount, setPassedCount] = useState(0);

  /**
   * `queued` = cards already waiting; ask past them so we keep a smooth buffer.
   * When `allowWrap` is true and everyone in this pass has been seen, cycle back through
   * passed profiles (the server ranks them by fewest/oldest passes) unless the only
   * eligible person is the one just swiped.
   */
  const fetchMore = useCallback(
    async (
      reset: boolean,
      queued = 0,
      options?: { allowWrap?: boolean; excludeId?: string | null },
    ) => {
      setFetching(true);
      try {
        const next = await loadCandidates(Math.min(20, (reset ? 0 : queued) + BATCH));
        if (reset) seen.current = new Set();
        const fresh = next.filter((c) => !seen.current.has(c.user_id));

        if (!reset && fresh.length === 0 && options?.allowWrap && next.length > 0) {
          const canCycle =
            next.length > 1 || (next.length === 1 && next[0]?.user_id !== options.excludeId);
          if (canCycle) {
            seen.current = new Set(next.map((c) => c.user_id));
            setQueue(next);
            setRemaining(next[0]?.remaining ?? 0);
            setStalled(false);
            return;
          }
        }

        fresh.forEach((c) => seen.current.add(c.user_id));
        setQueue((q) => (reset ? fresh : [...q, ...fresh]));
        setRemaining(next[0]?.remaining ?? 0);
        setStalled(!reset && fresh.length === 0);
      } catch (e) {
        logger.warn('Loading Friend Finder cards failed', e);
        setStalled(true);
        setError('We couldn’t load more people. Pull to try again.');
      } finally {
        setFetching(false);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    loadFriendFinderSettings(me.userId)
      .then((settings) => {
        if (cancelled) return;
        setLoaded({ status: 'ready', settings });
        setStalled(false);
        if (settings?.discoverable) {
          void fetchMore(true);
          void Promise.resolve(countPassedProfiles?.())
            .then((n) => {
              if (!cancelled && typeof n === 'number') setPassedCount(n);
            })
            .catch(() => {});
        }
      })
      .catch((e: unknown) => {
        logger.warn('Loading Friend Finder settings failed', e);
        if (!cancelled)
          setLoaded({
            status: 'error',
            message: 'We couldn’t load Friend Finder. Pull to try again.',
          });
      });
    return () => {
      cancelled = true;
    };
  }, [me.userId, refreshKey, fetchMore]);

  useEffect(() => onRemaining(remaining), [remaining, onRemaining]);

  const top = queue[0] ?? null;

  async function record(person: FriendFinderCandidate, decision: Decision, left: number) {
    try {
      const { result } = await swipe(person.user_id, decision);
      setRemaining((r) => Math.max(0, r - 1));
      if (decision === 'pass') setPassedCount((n) => n + 1);
      if (result === 'matched') setMatch(person);
      // When the queue empties, fetch the next batch or wrap around to deprioritized passes.
      if (left === 0 && !fetching) {
        void fetchMore(false, 0, { allowWrap: true, excludeId: person.user_id });
      } else if (left < 3 && !stalled && !fetching) {
        // Keep a small buffer so the next card is always ready.
        void fetchMore(false, left);
      }
    } catch (e) {
      logger.warn('Friend Finder swipe failed', e);
      // Put the card back so nothing is silently lost (e.g. the daily like limit).
      seen.current.add(person.user_id);
      setQueue((q) => [person, ...q.filter((c) => c.user_id !== person.user_id)]);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function decide(decision: Decision) {
    const person = queue[0];
    if (!person || busy) {
      Animated.spring(position, { toValue: { x: 0, y: 0 }, useNativeDriver: true }).start();
      return;
    }
    setBusy(true);
    setError(null);
    Animated.timing(position, {
      toValue: { x: (decision === 'like' ? 1 : -1) * (width + 120), y: 0 },
      duration: 260,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start(() => {
      setQueue((q) => q.slice(1));
      position.setValue({ x: 0, y: 0 });
      void record(person, decision, queue.length - 1);
    });
  }

  // The pan responder is created once; it calls the latest decide() through this ref.
  const decideRef = useRef<(d: Decision) => void>(() => {});
  useLayoutEffect(() => {
    decideRef.current = decide;
  });
  // The ref is only read inside gesture callbacks, never while rendering.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() => createSwipeResponder(position, decideRef));

  function block(person: FriendFinderCandidate) {
    Alert.alert(
      `Block ${person.display_name}?`,
      'They won’t see you in Friend Finder or the feed, and you won’t see them. They aren’t told.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () =>
            void blockMember(person.user_id, { userId: me.userId, universityId: me.universityId })
              .then(() => {
                setProfile(null);
                setQueue((q) => q.filter((c) => c.user_id !== person.user_id));
                setRemaining((r) => Math.max(0, r - 1));
              })
              .catch((e: unknown) => {
                logger.warn('Block failed', e);
                setError(authErrorMessage(e));
              }),
        },
      ],
    );
  }

  function report(person: FriendFinderCandidate) {
    setProfile(null);
    router.push({
      pathname: '/report',
      params: { userId: person.user_id, name: person.display_name },
    });
  }

  async function bringBackPasses() {
    setError(null);
    try {
      const n = await resetPasses();
      setPassedCount(0);
      if (!n) {
        setError('There’s no one you passed on to bring back.');
        return;
      }
      await fetchMore(true);
    } catch (e) {
      logger.warn('Resetting passes failed', e);
      setError(authErrorMessage(e));
    }
  }

  if (loaded.status === 'loading') return <LoadingState />;
  if (loaded.status === 'error') return <Notice tone="error" message={loaded.message} />;
  if (!loaded.settings?.discoverable) {
    return (
      <View style={{ flex: 1, justifyContent: 'center' }}>
        <EmptyState
          icon="people-outline"
          title="Find your people on campus"
          message="Turn on Friend Finder to see classmates at your university one at a time. Like someone, and if they like you back, you’re connected. Only people who turn it on can see you: your name, photo, major and interests. Never your email or location."
          action={{
            label: 'Turn on Friend Finder',
            onPress: () => router.push('/friend-finder/settings'),
          }}
        />
      </View>
    );
  }

  const rotate = position.x.interpolate({
    inputRange: [-width, 0, width],
    outputRange: ['-12deg', '0deg', '12deg'],
  });
  const likeOpacity = position.x.interpolate({
    inputRange: [20, SWIPE_THRESHOLD],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const passOpacity = position.x.interpolate({
    inputRange: [-SWIPE_THRESHOLD, -20],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const nextScale = position.x.interpolate({
    inputRange: [-width, 0, width],
    outputRange: [1, 0.94, 1],
    extrapolate: 'clamp',
  });
  const next = queue[1] ?? null;

  return (
    <View
      style={{
        flex: 1,
        gap: spacing.md,
        ...(isWide ? { width: '100%', maxWidth: 480, alignSelf: 'center' } : {}),
      }}
    >
      {error ? <Notice tone="error" message={error} /> : null}
      <View style={{ flex: 1 }}>
        {!top ? (
          fetching ? (
            <LoadingState />
          ) : (
            <View style={{ flex: 1, justifyContent: 'center', gap: spacing.md }}>
              <EmptyState
                icon="sparkles-outline"
                title="You’re all caught up"
                message="New people show up here as more classmates turn on Friend Finder. Add interests to get better matches."
              />
              {passedCount > 0 ? (
                <Button
                  label="See people you passed on"
                  variant="outline"
                  onPress={() => void bringBackPasses()}
                />
              ) : null}
              <Button
                label="Your matches"
                variant="ghost"
                onPress={() => router.push('/friend-finder')}
              />
            </View>
          )
        ) : (
          <>
            {next ? (
              <Animated.View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  transform: [{ scale: nextScale }],
                }}
              >
                <CandidateCard candidate={next} onViewProfile={() => {}} onMore={() => {}} />
              </Animated.View>
            ) : null}
            <Animated.View
              key={top.user_id}
              {...pan.panHandlers}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                transform: [{ translateX: position.x }, { translateY: position.y }, { rotate }],
              }}
            >
              <CandidateCard
                candidate={top}
                onViewProfile={() => setProfile(top)}
                onMore={() => setMenuFor(top)}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  stamp,
                  {
                    left: spacing.lg,
                    borderColor: palette.green[500],
                    opacity: likeOpacity,
                    transform: [{ rotate: '-14deg' }],
                  },
                ]}
              >
                <Text variant="heading" style={{ color: palette.green[500] }}>
                  LIKE
                </Text>
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={[
                  stamp,
                  {
                    right: spacing.lg,
                    borderColor: palette.red[500],
                    opacity: passOpacity,
                    transform: [{ rotate: '14deg' }],
                  },
                ]}
              >
                <Text variant="heading" style={{ color: palette.red[500] }}>
                  PASS
                </Text>
              </Animated.View>
            </Animated.View>
          </>
        )}
      </View>
      {top ? (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'center',
            alignItems: 'center',
            gap: spacing.xxl,
          }}
        >
          <RoundButton
            label={`Pass on ${top.display_name}`}
            size={64}
            background={scheme === 'dark' ? palette.neutral[0] : colors.background}
            icon="close"
            iconColor={colors.brand}
            onPress={() => decide('pass')}
          />
          <RoundButton
            label={`Like ${top.display_name}`}
            size={78}
            background={palette.green[500]}
            icon="heart"
            iconColor={palette.neutral[0]}
            onPress={() => decide('like')}
          />
        </View>
      ) : null}
      <ProfileSheet
        candidate={profile}
        onClose={() => setProfile(null)}
        onLike={() => {
          setProfile(null);
          decide('like');
        }}
        onPass={() => {
          setProfile(null);
          decide('pass');
        }}
        onReport={() => profile && report(profile)}
        onBlock={() => profile && block(profile)}
      />
      <ActionSheet
        visible={menuFor !== null}
        title={menuFor?.display_name ?? ''}
        onClose={() => setMenuFor(null)}
        actions={
          menuFor
            ? [
                {
                  text: 'View profile',
                  onPress: () => {
                    const p = menuFor;
                    setMenuFor(null);
                    setProfile(p);
                  },
                },
                {
                  text: 'Report',
                  onPress: () => {
                    const p = menuFor;
                    setMenuFor(null);
                    report(p);
                  },
                },
                {
                  text: 'Block',
                  destructive: true,
                  onPress: () => {
                    const p = menuFor;
                    setMenuFor(null);
                    block(p);
                  },
                },
              ]
            : []
        }
      />
      <MatchModal
        match={match}
        me={{ name: me.name, avatarPath: me.avatarPath }}
        onClose={() => setMatch(null)}
      />
    </View>
  );
}

/** Drag sideways to decide; let go early and the card springs back. */
function createSwipeResponder(
  position: Animated.ValueXY,
  decideRef: { current: (d: Decision) => void },
) {
  const springBack = () =>
    Animated.spring(position, {
      toValue: { x: 0, y: 0 },
      friction: 6,
      useNativeDriver: true,
    }).start();
  return PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderMove: (_, g) => position.setValue({ x: g.dx, y: g.dy * 0.2 }),
    onPanResponderRelease: (_, g) => {
      if (g.dx > SWIPE_THRESHOLD || g.vx > 1.2) decideRef.current('like');
      else if (g.dx < -SWIPE_THRESHOLD || g.vx < -1.2) decideRef.current('pass');
      else springBack();
    },
    onPanResponderTerminate: springBack,
  });
}

const stamp = {
  position: 'absolute' as const,
  top: 28,
  borderWidth: 3,
  borderRadius: 8,
  paddingHorizontal: 12,
  paddingVertical: 2,
};

function RoundButton({
  label,
  size,
  background,
  icon,
  iconColor,
  onPress,
}: {
  label: string;
  size: number;
  background: string;
  icon: 'close' | 'heart';
  iconColor: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: background,
        borderWidth: 1,
        borderColor: colors.border,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale: pressed ? 0.92 : 1 }],
        shadowColor: palette.neutral[950],
        shadowOpacity: 0.3,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      })}
    >
      <Ionicons name={icon} size={size * 0.46} color={iconColor} />
    </Pressable>
  );
}
