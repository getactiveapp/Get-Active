import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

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
import { authErrorMessage } from '@/features/auth';
import { formatEventDay, useCampus } from '@/features/events';
import {
  NOTE_MAX,
  SUSPEND_OPTIONS,
  SUSPENSION_ALLOWS,
  SUSPENSION_PAUSES,
  type Suspension,
  liftSuspension,
  listSuspensions,
  suspendMember,
  suspensionEndText,
} from '@/features/safety';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

const DURATIONS = SUSPEND_OPTIONS.filter((o) => o.value !== null) as {
  value: number;
  label: string;
}[];

/**
 * Spec §15, §42, §44: University Admins pause a member's account for a set time with a reason,
 * see who is paused, and lift it early with a note. Everything is in the audit log and the
 * member is told the reason.
 */
export default function SuspensionsScreen() {
  const { spacing } = useTheme();
  const params = useLocalSearchParams<{ userId?: string; name?: string }>();
  const [showEnded, setShowEnded] = useState(false);
  const list = useQuery(
    `suspensions:${showEnded}`,
    () => listSuspensions(showEnded),
    'We couldn’t load suspensions.',
    { keepPrevious: true },
  );
  const [done, setDone] = useState<string | null>(null);

  return (
    <Screen edges={['left', 'right']} keyboardAware refreshing={false} onRefresh={list.reload}>
      {params.userId ? (
        <SuspendForm
          userId={params.userId}
          name={params.name ?? 'this member'}
          onDone={(msg) => {
            setDone(msg);
            list.reload();
          }}
        />
      ) : null}
      {done ? <Notice tone="success" message={done} /> : null}
      <Card>
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">While an account is paused</Text>
          <Text variant="caption" color="textMuted">
            Paused: {SUSPENSION_PAUSES.join(', ')}.
          </Text>
          <Text variant="caption" color="textMuted">
            Still works: {SUSPENSION_ALLOWS.join(', ')}.
          </Text>
        </View>
      </Card>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          label="Current"
          size="md"
          fullWidth={false}
          variant={showEnded ? 'outline' : 'primary'}
          onPress={() => setShowEnded(false)}
        />
        <Button
          label="Include ended"
          size="md"
          fullWidth={false}
          variant={showEnded ? 'primary' : 'outline'}
          onPress={() => setShowEnded(true)}
        />
      </View>
      {list.status === 'idle' || list.status === 'loading' ? (
        <LoadingState />
      ) : list.status === 'error' ? (
        <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
      ) : !list.data.length ? (
        <EmptyState
          icon="pause-circle-outline"
          title="No paused accounts"
          message="Pause an account from a report or from the member’s page."
        />
      ) : (
        list.data.map((s) => <SuspensionCard key={s.id} s={s} onDone={list.reload} />)
      )}
    </Screen>
  );
}

function SuspendForm({
  userId,
  name,
  onDone,
}: {
  userId: string;
  name: string;
  onDone: (msg: string) => void;
}) {
  const { colors, radius, spacing } = useTheme();
  const [days, setDays] = useState<number>(3);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  if (sent) return null;

  async function submit() {
    if (reason.trim().length < 5) {
      setError('Add a reason (at least 5 characters). The member sees it.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await suspendMember(userId, days, reason);
      setSent(true);
      onDone(`${name}’s account is paused. They’ve been told why.`);
    } catch (e) {
      logger.warn('Suspend failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="subheading">Pause {name}’s account</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {DURATIONS.map((o) => {
            const selected = days === o.value;
            return (
              <Pressable
                key={o.label}
                accessibilityRole="radio"
                accessibilityState={{ selected, checked: selected }}
                onPress={() => setDays(o.value)}
                hitSlop={{ top: 6, bottom: 6 }}
                style={{
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.xs,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: selected ? colors.brand : colors.border,
                  backgroundColor: selected ? colors.brandSoft : 'transparent',
                  minHeight: 36,
                  justifyContent: 'center',
                }}
              >
                <Text variant="caption" color={selected ? 'brand' : 'text'}>
                  {o.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Input
          label="Reason (the member sees this)"
          value={reason}
          onChangeText={setReason}
          maxLength={NOTE_MAX}
          multiline
        />
        {error ? <Notice tone="error" message={error} /> : null}
        <Button
          label="Pause account"
          variant="danger"
          loading={busy}
          onPress={() => void submit()}
        />
      </View>
    </Card>
  );
}

function SuspensionCard({ s, onDone }: { s: Suspension; onDone: () => void }) {
  const { spacing } = useTheme();
  const campus = useCampus();
  const [lifting, setLifting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const day = (iso: string) => formatEventDay(new Date(iso), campus.timeZone);

  async function lift() {
    if (note.trim().length < 5) {
      setError('Add a note (5 to 500 characters).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await liftSuspension(s.id, note);
      onDone();
    } catch (e) {
      logger.warn('Lift failed', e);
      setError(authErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Card>
      <View style={{ gap: spacing.xs }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text variant="bodyStrong" style={{ flex: 1 }}>
            {s.display_name}
          </Text>
          <Badge label={s.active ? 'Paused' : 'Ended'} tone={s.active ? 'orange' : 'neutral'} />
        </View>
        <Text>{s.reason}</Text>
        <Text variant="caption" color="textMuted">
          Since {day(s.created_at)}
          {s.created_by_name ? ` · by ${s.created_by_name}` : ''} ·{' '}
          {s.lifted_at ? `Lifted ${day(s.lifted_at)}` : suspensionEndText(s.ends_at)}
        </Text>
        {s.lift_note ? (
          <Text variant="caption" color="textMuted">
            Lift note: {s.lift_note}
          </Text>
        ) : null}
        {s.active && !lifting ? (
          <Button
            label="Lift early…"
            variant="outline"
            size="md"
            fullWidth={false}
            onPress={() => setLifting(true)}
          />
        ) : null}
        {lifting ? (
          <>
            <Input
              label="Why lift it now?"
              value={note}
              onChangeText={setNote}
              maxLength={NOTE_MAX}
            />
            {error ? <Notice tone="error" message={error} /> : null}
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button
                label="Lift"
                size="md"
                fullWidth={false}
                loading={busy}
                onPress={() => void lift()}
              />
              <Button
                label="Cancel"
                variant="ghost"
                size="md"
                fullWidth={false}
                onPress={() => setLifting(false)}
              />
            </View>
          </>
        ) : null}
      </View>
    </Card>
  );
}
