import { useState } from 'react';
import { View } from 'react-native';

import { ReasonPrompt } from '@/components/admin/parts';
import { Chip } from '@/components/chip';
import { Button, Card, ErrorState, Text } from '@/components/ui';
import {
  fetchMemberMemberships,
  isCurrentMembership,
  membershipSourceLabel,
  setActiveAlum,
} from '@/features/alumni';
import { authErrorMessage } from '@/features/auth';
import { formatEventDay } from '@/features/events';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AccountType, VerificationStatus } from '@/types/database';

const LENGTHS: { label: string; days: number | null }[] = [
  { label: 'No end date', days: null },
  { label: '6 months', days: 182 },
  { label: '1 year', days: 365 },
];

/**
 * Admin member page: Active Alum membership for a verified Alumni / Active Alum member.
 * University Admins can start or end a complimentary membership (audited, with a reason);
 * paid memberships end with billing. The account type follows the membership in the database.
 */
export function ActiveAlumCard({
  member,
  timeZone,
  onChanged,
}: {
  member: { id: string; accountType: AccountType; verificationStatus: VerificationStatus };
  timeZone: string;
  onChanged: () => void;
}) {
  const { spacing } = useTheme();
  const list = useQuery(
    `member-memberships:${member.id}:${member.accountType}`,
    () => fetchMemberMemberships(member.id),
    'We couldn’t load their Active Alum membership.',
    { keepPrevious: true },
  );
  const [mode, setMode] = useState<'grant' | 'end' | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (member.accountType !== 'alumni' && member.accountType !== 'active_alum') return null;
  if (member.verificationStatus !== 'verified') return null;
  const day = (iso: string) => formatEventDay(new Date(iso), timeZone);
  const current =
    list.status === 'ready' ? (list.data.find((m) => isCurrentMembership(m)) ?? null) : null;

  async function confirm() {
    if (!mode) return;
    setBusy(true);
    setError(null);
    try {
      await setActiveAlum(
        member.id,
        mode === 'grant',
        mode === 'grant' && days ? new Date(Date.now() + days * 86_400_000) : null,
        reason,
      );
      setDone(mode === 'grant' ? 'Active Alum membership started.' : 'Membership ended.');
      setMode(null);
      list.reload();
      onChanged();
    } catch (e) {
      logger.warn('Changing the Active Alum membership failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function start(next: 'grant' | 'end') {
    setMode(next);
    setReason('');
    setError(null);
    setDone(null);
    setDays(null);
  }

  return (
    <Card>
      <View style={{ gap: spacing.sm }}>
        <Text variant="subheading">Active Alum</Text>
        <Text variant="caption" color="textMuted">
          Active Alum can post, host events, see attendance and analytics for their events, and get
          event tips. Paid memberships aren’t available yet, so you can give a complimentary one.
        </Text>
        {list.status === 'error' ? (
          <ErrorState message={list.message} retry={{ label: 'Try again', onPress: list.reload }} />
        ) : current ? (
          <Text>
            {membershipSourceLabel(current.source)} since {day(current.starts_at)}
            {current.ends_at ? `, until ${day(current.ends_at)}` : ', no end date'}
          </Text>
        ) : list.status === 'ready' ? (
          <Text color="textMuted">No current membership.</Text>
        ) : null}
        {done ? <Text color="textMuted">{done}</Text> : null}
        {mode === 'grant' ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              {LENGTHS.map((l) => (
                <Chip
                  key={l.label}
                  role="radio"
                  label={l.label}
                  selected={days === l.days}
                  onPress={() => setDays(l.days)}
                />
              ))}
            </View>
            <ReasonPrompt
              label="Why are you giving them Active Alum? (shared with them)"
              confirmLabel="Give Active Alum"
              busy={busy}
              error={error}
              value={reason}
              onChange={setReason}
              onConfirm={() => void confirm()}
              onCancel={() => setMode(null)}
            />
          </>
        ) : mode === 'end' ? (
          <ReasonPrompt
            label="Why are you ending their membership?"
            confirmLabel="End membership"
            danger
            busy={busy}
            error={error}
            value={reason}
            onChange={setReason}
            onConfirm={() => void confirm()}
            onCancel={() => setMode(null)}
          />
        ) : list.status !== 'ready' ? null : current ? (
          current.source === 'complimentary' ? (
            <Button label="End membership…" variant="outline" onPress={() => start('end')} />
          ) : (
            <Text variant="caption" color="textMuted">
              Paid memberships end when the subscription ends.
            </Text>
          )
        ) : (
          <Button label="Give Active Alum…" variant="outline" onPress={() => start('grant')} />
        )}
      </View>
    </Card>
  );
}
