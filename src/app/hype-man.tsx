import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionSheet } from '@/components/action-sheet';
import { HypeManReply } from '@/components/hype-man/reply';
import { EmptyState, ErrorState, LoadingState, Notice, Screen, Text } from '@/components/ui';
import { useSession } from '@/features/auth';
import {
  askHypeMan,
  deleteAllConversations,
  deleteConversation,
  getHypeManStatus,
  loadLatestConversation,
  MAX_MESSAGE_CHARS,
  startersFor,
  type HypeManEventCard,
  type HypeManMessage,
  type Starter,
} from '@/features/hype-man';
import { usePermissions } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useResponsive, useTheme } from '@/theme';

/** Only replies saved on the server (uuid ids) can be reported. */
const SAVED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function openEvent(event: HypeManEventCard) {
  if (event.kind === 'campus') {
    router.push({ pathname: '/events/[id]', params: { id: event.id } });
  } else {
    router.push({ pathname: '/next-door/events/[id]', params: { id: event.id, kind: event.kind } });
  }
}

function StarterList({
  starters,
  onPick,
  disabled,
}: {
  starters: Starter[];
  onPick?: (q: string) => void;
  disabled?: boolean;
}) {
  const { colors, radius, spacing } = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      {starters.map((s) => (
        <Pressable
          key={s.question}
          accessibilityRole="button"
          accessibilityState={{ disabled: Boolean(disabled) }}
          accessibilityLabel={disabled ? `${s.question} (not available yet)` : `Ask: ${s.question}`}
          disabled={disabled}
          onPress={() => onPick?.(s.question)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.md,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.cardPressed : colors.card,
            opacity: disabled ? 0.6 : 1,
          })}
        >
          <Ionicons name={s.icon} size={20} color={disabled ? colors.textMuted : colors.brand} />
          <Text style={{ flex: 1 }} color={disabled ? 'textSecondary' : 'text'}>
            {s.question}
          </Text>
          {disabled ? null : <Ionicons name="arrow-up-circle" size={20} color={colors.textMuted} />}
        </Pressable>
      ))}
    </View>
  );
}

function NotSetUp({ starters }: { starters: Starter[] }) {
  const { colors, spacing } = useTheme();
  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <View style={{ alignItems: 'center', gap: spacing.md, paddingTop: spacing.lg }}>
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.brandSoft,
          }}
        >
          <Ionicons name="construct-outline" size={30} color={colors.brand} />
        </View>
        <Text variant="heading" align="center" accessibilityRole="header">
          HYPE MAN isn’t set up yet
        </Text>
        <Text color="textSecondary" align="center">
          HYPE MAN’s AI hasn’t been connected to Get Active yet, so it can’t answer questions right
          now. Nothing you type here is sent anywhere until it is.
        </Text>
      </View>
      <View style={{ gap: spacing.sm }}>
        <Text variant="overline" color="textSecondary">
          When it’s ready, you can ask
        </Text>
        <StarterList starters={starters} disabled />
      </View>
      <Text variant="caption" color="textMuted" align="center">
        HYPE MAN answers from verified Get Active events and Open-Meteo weather. It has no ads,
        sponsored answers or paid picks.
      </Text>
    </Screen>
  );
}

function Bubble({ text }: { text: string }) {
  const { colors, radius, spacing } = useTheme();
  const { isWide } = useResponsive();
  return (
    <View
      style={{
        alignSelf: 'flex-end',
        maxWidth: isWide ? '72%' : '85%',
        paddingVertical: spacing.sm,
        paddingHorizontal: spacing.md,
        borderRadius: radius.lg,
        borderBottomRightRadius: 4,
        backgroundColor: colors.primary,
      }}
    >
      <Text color="onPrimary">{text}</Text>
    </View>
  );
}

type Problem = { tone: 'error' | 'info'; message: string } | null;

function Chat({
  userId,
  starters,
  initial,
  initialPrompt = '',
}: {
  userId: string;
  starters: Starter[];
  initial: { id: string; messages: HypeManMessage[] } | null;
  /** Question carried over from Search; pre-fills the box so the person can review and send. */
  initialPrompt?: string;
}) {
  const { colors, radius, spacing } = useTheme();
  const { horizontalPadding, maxContentWidth } = useResponsive();
  const chatFrame = {
    width: '100%' as const,
    maxWidth: maxContentWidth('default'),
    alignSelf: 'center' as const,
  };
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const [conversationId, setConversationId] = useState<string | null>(initial?.id ?? null);
  const [messages, setMessages] = useState<HypeManMessage[]>(initial?.messages ?? []);
  const [draft, setDraft] = useState(initialPrompt);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || sending) return;
    setProblem(null);
    setSending(true);
    setDraft('');
    const pending: HypeManMessage = {
      id: `pending-${Date.now()}`,
      role: 'user',
      content: question,
      answer: null,
      created_at: new Date().toISOString(),
    };
    setMessages((m) => [...m, pending]);
    try {
      const result = await askHypeMan(question, conversationId);
      if (result.kind === 'answered') {
        setConversationId(result.conversationId);
        setMessages((m) => [...m, result.message]);
        setRemaining(result.remainingToday);
      } else if (result.kind === 'not_configured') {
        setMessages((m) => m.filter((x) => x.id !== pending.id));
        setNotConfigured(true);
      } else if (result.kind === 'rate_limited') {
        setMessages((m) => m.filter((x) => x.id !== pending.id));
        setDraft(question);
        setProblem({ tone: 'info', message: result.message });
      } else {
        if (result.kind === 'failed' && result.conversationId)
          setConversationId(result.conversationId);
        setProblem({ tone: 'error', message: result.message });
      }
    } catch (e) {
      logger.error('HYPE MAN request failed', e);
      setMessages((m) => m.filter((x) => x.id !== pending.id));
      setDraft(question);
      setProblem({
        tone: 'error',
        message: 'Couldn’t reach HYPE MAN. Check your connection and try again.',
      });
    } finally {
      setSending(false);
    }
  };

  const clearChat = () => {
    setConversationId(null);
    setMessages([]);
    setProblem(null);
  };

  const remove = async (all: boolean) => {
    try {
      if (all) await deleteAllConversations(userId);
      else if (conversationId) await deleteConversation(conversationId);
      clearChat();
    } catch (e) {
      logger.error('Deleting HYPE MAN history failed', e);
      setProblem({ tone: 'error', message: 'Couldn’t delete your HYPE MAN history. Try again.' });
    }
  };

  if (notConfigured) return <NotSetUp starters={starters} />;

  const tooLong = draft.trim().length > MAX_MESSAGE_CHARS;
  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="HYPE MAN chat options"
              // 22dp icon + 13dp on each side = 48dp touch target (Phase 14).
              hitSlop={13}
              onPress={() => setMenuOpen(true)}
            >
              <Ionicons name="ellipsis-horizontal" size={22} color={colors.text} />
            </Pressable>
          ),
        }}
      />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.background }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        <ScrollView
          ref={scroll}
          contentContainerStyle={[
            chatFrame,
            {
              paddingHorizontal: horizontalPadding,
              paddingVertical: spacing.lg,
              gap: spacing.md,
              flexGrow: 1,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
        >
          {messages.length === 0 ? (
            <View style={{ gap: spacing.md }}>
              <Text variant="heading" accessibilityRole="header">
                What’s good? I’m HYPE MAN.
              </Text>
              <Text color="textSecondary">
                Ask about events, the weather, or what’s popular on campus. I answer from Get Active
                data and Open-Meteo, and I’ll mark which parts are verified.
              </Text>
              <StarterList starters={starters} onPick={(q) => void send(q)} disabled={sending} />
            </View>
          ) : (
            messages.map((m) =>
              m.role === 'user' ? (
                <Bubble key={m.id} text={m.content} />
              ) : (
                <HypeManReply
                  key={m.id}
                  answer={m.answer}
                  fallbackText={m.content}
                  onOpenEvent={openEvent}
                  onReport={
                    SAVED_ID.test(m.id)
                      ? () =>
                          router.push({ pathname: '/report', params: { messageId: m.id } } as never)
                      : undefined
                  }
                />
              ),
            )
          )}
          {sending ? (
            <View
              accessibilityLiveRegion="polite"
              style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}
            >
              <Ionicons name="sparkles" size={14} color={colors.brand} />
              <Text color="textSecondary">HYPE MAN is checking…</Text>
            </View>
          ) : null}
          {problem ? <Notice tone={problem.tone} message={problem.message} /> : null}
        </ScrollView>
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.border,
            backgroundColor: colors.background,
          }}
        >
          <View
            style={[
              chatFrame,
              {
                paddingHorizontal: horizontalPadding,
                paddingTop: spacing.sm,
                paddingBottom: spacing.sm + insets.bottom,
                gap: 4,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm }}>
              <TextInput
                accessibilityLabel="Ask HYPE MAN"
                placeholder="Ask HYPE MAN…"
                placeholderTextColor={colors.textMuted}
                value={draft}
                onChangeText={setDraft}
                multiline
                maxLength={MAX_MESSAGE_CHARS + 50}
                style={{
                  flex: 1,
                  minHeight: 44,
                  maxHeight: 120,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.sm,
                  borderRadius: radius.lg,
                  borderWidth: 1,
                  borderColor: tooLong ? colors.danger : colors.border,
                  backgroundColor: colors.surface,
                  color: colors.text,
                  fontSize: 16,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send"
                accessibilityState={{ disabled: sending || !draft.trim() || tooLong }}
                disabled={sending || !draft.trim() || tooLong}
                onPress={() => void send(draft)}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: pressed ? colors.primaryPressed : colors.primary,
                  opacity: sending || !draft.trim() || tooLong ? 0.5 : 1,
                })}
              >
                <Ionicons name="arrow-up" size={22} color={colors.onPrimary} />
              </Pressable>
            </View>
            <Text variant="caption" color={tooLong ? 'danger' : 'textMuted'}>
              {tooLong
                ? `Questions can be up to ${MAX_MESSAGE_CHARS} characters (${draft.trim().length}).`
                : remaining !== null && remaining <= 10
                  ? `${remaining} questions left today.`
                  : 'AI suggestions can be wrong. Verified items come from Get Active or Open-Meteo.'}
            </Text>
          </View>
        </View>
      </KeyboardAvoidingView>
      <ActionSheet
        visible={menuOpen}
        title="HYPE MAN"
        onClose={() => setMenuOpen(false)}
        actions={[
          { text: 'New chat', onPress: clearChat },
          ...(conversationId
            ? [{ text: 'Delete this chat', destructive: true, onPress: () => void remove(false) }]
            : []),
          {
            text: 'Delete all HYPE MAN history',
            destructive: true,
            onPress: () => void remove(true),
          },
        ]}
      />
    </>
  );
}

export default function HypeManScreen() {
  const { session, status: sessionStatus } = useSession();
  const { permissions } = usePermissions();
  const userId = sessionStatus === 'signed_in' ? (session?.user.id ?? null) : null;
  const status = useQuery(
    userId ? `hype-man-status:${userId}` : null,
    async () => {
      const s = await getHypeManStatus();
      const latest = s.kind === 'ready' && s.configured ? await loadLatestConversation() : null;
      return { s, latest };
    },
    'Couldn’t reach HYPE MAN.',
  );
  const starters = startersFor(permissions.has('community.next_door'));
  const params = useLocalSearchParams<{ initialPrompt?: string | string[] }>();
  const rawPrompt = Array.isArray(params.initialPrompt)
    ? params.initialPrompt[0]
    : params.initialPrompt;
  const initialPrompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';

  if (!userId) {
    return (
      <Screen scroll={false} edges={['left', 'right', 'bottom']}>
        <EmptyState
          icon="chatbubble-ellipses-outline"
          title="Sign in to use HYPE MAN"
          message="HYPE MAN answers from your campus’s Get Active events, so it needs a signed-in, verified account."
        />
      </Screen>
    );
  }
  if (status.status === 'idle' || status.status === 'loading') {
    return (
      <Screen scroll={false} edges={['left', 'right', 'bottom']}>
        <LoadingState message="Loading HYPE MAN…" />
      </Screen>
    );
  }
  if (status.status === 'error') {
    return (
      <Screen scroll={false} edges={['left', 'right', 'bottom']}>
        <ErrorState
          message={status.message}
          retry={{ label: 'Try again', onPress: status.reload }}
        />
      </Screen>
    );
  }
  const { s, latest } = status.data;
  if (s.kind === 'not_allowed') {
    return (
      <Screen scroll={false} edges={['left', 'right', 'bottom']}>
        <EmptyState
          icon="lock-closed-outline"
          title="HYPE MAN isn’t available yet"
          message={s.message}
        />
      </Screen>
    );
  }
  if (!s.configured) return <NotSetUp starters={starters} />;
  return (
    <Chat userId={userId} starters={starters} initial={latest} initialPrompt={initialPrompt} />
  );
}
