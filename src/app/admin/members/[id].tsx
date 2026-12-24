import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ActiveAlumCard } from '@/components/admin/active-alum-card';
import { ReasonPrompt, StatGrid, StatTile } from '@/components/admin/parts';
import { Avatar } from '@/components/avatar';
import { Chip } from '@/components/chip';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  GRANT_LABELS,
  STATUS_BADGE,
  auditLabel,
  changeAccountType,
  getMember,
  grantLabel,
  grantPermission,
  revokePermission,
  setAppOwner,
  setUniversityAdmin,
  setVerification,
  type MemberDetails,
} from '@/features/admin';
import { authErrorMessage } from '@/features/auth';
import { formatEventDay, useCampus } from '@/features/events';
import { ACCOUNT_TYPE_LABELS, GRANTABLE_PERMISSIONS } from '@/features/rbac';
import { logger } from '@/lib/logger';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';

type Action =
  | { kind: 'owner'; make: boolean }
  | { kind: 'admin'; make: boolean }
  | { kind: 'type' }
  | { kind: 'verify'; verified: boolean }
  | { kind: 'grant'; permission: string; days: number | null }
  | { kind: 'revoke'; grantId: string; permission: string };

const GRANT_LENGTHS: { label: string; days: number | null }[] = [
  { label: 'No end date', days: null },
  { label: '30 days', days: 30 },
  { label: '1 semester (120 days)', days: 120 },
  { label: '1 year', days: 365 },
];

function actionText(
  a: Action,
  m: MemberDetails,
): { prompt: string; confirm: string; danger: boolean } {
  switch (a.kind) {
    case 'owner':
      return a.make
        ? {
            prompt: 'Why are you making them a Get Active Owner?',
            confirm: 'Make Owner',
            danger: false,
          }
        : {
            prompt: 'Why are you removing their Owner role? (shared with them)',
            confirm: 'Remove Owner role',
            danger: true,
          };
    case 'admin':
      return a.make
        ? {
            prompt: 'Why are you making them a University Admin?',
            confirm: 'Make University Admin',
            danger: false,
          }
        : {
            prompt: 'Why are you removing their admin role? (shared with them)',
            confirm: 'Remove admin role',
            danger: true,
          };
    case 'type': {
      const to = m.accountType === 'faculty' ? 'Staff' : 'Faculty';
      return {
        prompt: `Why switch them to ${to}? (shared with them)`,
        confirm: `Switch to ${to}`,
        danger: false,
      };
    }
    case 'verify':
      return a.verified
        ? {
            prompt: 'Why restore their verification? (shared with them)',
            confirm: 'Restore verification',
            danger: false,
          }
        : {
            prompt:
              'Why remove their verification? They lose access until restored. (shared with them)',
            confirm: 'Remove verification',
            danger: true,
          };
    case 'grant':
      return {
        prompt: `Why give them “${grantLabel(a.permission)}”?`,
        confirm: 'Give access',
        danger: false,
      };
    case 'revoke':
      return {
        prompt: `Why remove “${grantLabel(a.permission)}”? (shared with them)`,
        confirm: 'Remove access',
        danger: true,
      };
  }
}

async function run(a: Action, m: MemberDetails, reason: string) {
  switch (a.kind) {
    case 'owner':
      return setAppOwner(m.id, a.make, reason);
    case 'admin':
      return setUniversityAdmin(m.id, a.make, reason);
    case 'type':
      return changeAccountType(m.id, m.accountType === 'faculty' ? 'staff' : 'faculty', reason);
    case 'verify':
      return setVerification(m.id, a.verified, reason);
    case 'grant':
      return grantPermission(
        m.id,
        a.permission,
        a.days ? new Date(Date.now() + a.days * 86_400_000) : null,
        reason,
      );
    case 'revoke':
      return revokePermission(a.grantId, reason);
  }
}

/** One member: roles, individual access, verification and their audit trail. */
export default function MemberScreen() {
  const { spacing } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const campus = useCampus();
  const data = useQuery(
    id ? `member:${id}` : null,
    () => getMember(id ?? ''),
    'We couldn’t load this member.',
    {
      keepPrevious: true,
    },
  );
  const [action, setAction] = useState<Action | null>(null);
  const [pickGrant, setPickGrant] = useState<string | null>(null);
  const [grantDays, setGrantDays] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (data.status === 'idle' || data.status === 'loading' || campus.loading)
    return <LoadingState />;
  if (data.status === 'error')
    return (
      <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
    );
  const m = data.data;
  const tz = campus.timeZone;
  const status = STATUS_BADGE[m.verificationStatus];
  const day = (iso: string) => formatEventDay(new Date(iso), tz);
  const available = GRANTABLE_PERMISSIONS.filter(
    (p) => !m.rolePermissions.includes(p) && !m.grants.some((g) => g.permission === p),
  );

  function start(a: Action) {
    setAction(a);
    setReason('');
    setError(null);
    setDone(null);
  }

  async function confirm() {
    if (!action) return;
    setBusy(true);
    setError(null);
    try {
      await run(action, m, reason);
      setDone(actionText(action, m).confirm + ': done.');
      setAction(null);
      setPickGrant(null);
      data.reload();
    } catch (e) {
      logger.warn('Admin member action failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const prompt = (a: Action['kind']) =>
    action && action.kind === a ? (
      <ReasonPrompt
        label={actionText(action, m).prompt}
        confirmLabel={actionText(action, m).confirm}
        danger={actionText(action, m).danger}
        busy={busy}
        error={error}
        value={reason}
        onChange={setReason}
        onConfirm={() => void confirm()}
        onCancel={() => setAction(null)}
      />
    ) : null;

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload} keyboardAware>
      <Card>
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
            <Avatar path={m.avatarPath} name={m.displayName} size={60} />
            <View style={{ flex: 1 }}>
              <Text variant="heading">{m.displayName || 'Unnamed account'}</Text>
              {m.username ? <Text color="textMuted">@{m.username}</Text> : null}
              <Text variant="caption" color="textMuted">
                {m.email}
                {m.emailConfirmed ? '' : ' (not confirmed)'}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            <Badge label={ACCOUNT_TYPE_LABELS[m.accountType]} tone="neutral" />
            {m.owner ? <Badge label="Owner" tone="brand" /> : null}
            {m.admin ? <Badge label="University Admin" tone={m.owner ? 'dark' : 'brand'} /> : null}
            <Badge label={status.label} tone={status.tone} />
          </View>
          {m.jobTitle ? <Text>{m.jobTitle}</Text> : null}
          {m.graduationYear ? <Text color="textMuted">Class of {m.graduationYear}</Text> : null}
          <Text variant="caption" color="textMuted">
            Joined {day(m.createdAt)}
          </Text>
          {m.verificationNote ? (
            <Notice tone="info" title="Note on their account" message={m.verificationNote} />
          ) : null}
          {m.yardRestriction ? (
            <Notice
              tone="brand"
              title="Yard access paused"
              message={`${m.yardRestriction.reason}${m.yardRestriction.endsAt ? ` · until ${day(m.yardRestriction.endsAt)}` : ' · permanent'}`}
            />
          ) : null}
        </View>
      </Card>
      {done ? <Notice tone="success" message={done} /> : null}

      <StatGrid>
        <StatTile label="Events created" value={String(m.counts.eventsCreated)} />
        <StatTile label="Posts" value={String(m.counts.posts)} />
        <StatTile label="Check-ins" value={String(m.counts.checkIns)} />
        <StatTile label="Yard listings" value={String(m.counts.yardListings)} />
      </StatGrid>

      {!m.isSelf && !m.admin && !m.owner ? (
        <Button
          label="Pause account…"
          variant="outline"
          accessibilityHint="Suspend this member for a set time, with a reason"
          onPress={() =>
            router.push({
              pathname: '/admin/suspensions',
              params: { userId: m.id, name: m.displayName },
            } as never)
          }
        />
      ) : null}

      {m.verificationStatus === 'pending' ? (
        <Button label="Review in Verify accounts" onPress={() => router.push('/review-accounts')} />
      ) : null}

      {m.isSelf ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <Text color="textMuted">
              This is your account. Another University Admin has to change your account type, access
              or verification.
            </Text>
            {m.owner && action?.kind === 'owner' ? (
              prompt('owner')
            ) : m.owner && m.ownerCount > 1 ? (
              <Button
                label="Step down as Owner…"
                variant="outline"
                onPress={() => start({ kind: 'owner', make: false })}
              />
            ) : m.owner ? (
              <Text variant="caption" color="textMuted">
                You’re the only Owner, so you can’t step down until you appoint another.
              </Text>
            ) : null}
            {m.admin && action?.kind === 'admin' ? (
              prompt('admin')
            ) : m.admin && m.adminCount > 1 ? (
              <Button
                label="Step down as University Admin…"
                variant="outline"
                onPress={() => start({ kind: 'admin', make: false })}
              />
            ) : m.admin ? (
              <Text variant="caption" color="textMuted">
                You’re the only University Admin, so you can’t step down until you appoint another.
              </Text>
            ) : null}
          </View>
        </Card>
      ) : (
        <>
          {m.viewerIsOwner || m.owner ? (
            <Card>
              <View style={{ gap: spacing.sm }}>
                <Text variant="subheading">Owner</Text>
                <Text variant="caption" color="textMuted">
                  Owners have full access across Get Active, including all University Admin tools,
                  without needing a school employee email.
                </Text>
                {m.owner ? (
                  <Text>
                    Owner since {day(m.owner.grantedAt)}
                    {m.owner.grantedBy ? `, appointed by ${m.owner.grantedBy}` : ''}
                  </Text>
                ) : null}
                {m.viewerIsOwner ? (
                  action?.kind === 'owner' ? (
                    prompt('owner')
                  ) : m.owner ? (
                    <Button
                      label="Remove Owner role…"
                      variant="outline"
                      disabled={m.ownerCount <= 1}
                      onPress={() => start({ kind: 'owner', make: false })}
                    />
                  ) : m.emailConfirmed ? (
                    <Button
                      label="Make Owner…"
                      variant="outline"
                      onPress={() => start({ kind: 'owner', make: true })}
                    />
                  ) : (
                    <Text variant="caption" color="textMuted">
                      This member must confirm their email before being made an Owner.
                    </Text>
                  )
                ) : (
                  <Text variant="caption" color="textMuted">
                    Only another Owner can change this role.
                  </Text>
                )}
              </View>
            </Card>
          ) : null}

          <Card>
            <View style={{ gap: spacing.sm }}>
              <Text variant="subheading">University Admin</Text>
              <Text variant="caption" color="textMuted">
                {m.viewerIsOwner
                  ? 'Admins manage members, events, moderation, settings and the audit log. As an Owner, you can appoint any verified member or remove any University Admin.'
                  : 'Admins manage members, events, moderation, settings and the audit log. Only verified Faculty or Staff can be admins, and your school always keeps at least one.'}
              </Text>
              {m.admin ? (
                <Text>
                  Admin since {day(m.admin.grantedAt)}
                  {m.admin.grantedBy ? `, appointed by ${m.admin.grantedBy}` : ''}
                </Text>
              ) : null}
              {action?.kind === 'admin' ? (
                prompt('admin')
              ) : m.admin ? (
                <Button
                  label="Remove admin role…"
                  variant="outline"
                  disabled={m.adminCount <= 1 && !m.viewerIsOwner}
                  onPress={() => start({ kind: 'admin', make: false })}
                />
              ) : m.verificationStatus === 'verified' &&
                (m.viewerIsOwner || m.accountType === 'faculty' || m.accountType === 'staff') ? (
                <Button
                  label="Make University Admin…"
                  variant="outline"
                  onPress={() => start({ kind: 'admin', make: true })}
                />
              ) : (
                <Text variant="caption" color="textMuted">
                  {m.viewerIsOwner
                    ? 'Only verified members can be appointed.'
                    : 'Only verified Faculty or Staff can be appointed.'}
                </Text>
              )}
            </View>
          </Card>

          {(m.accountType === 'faculty' || m.accountType === 'staff') &&
          m.verificationStatus !== 'rejected' ? (
            <Card>
              <View style={{ gap: spacing.sm }}>
                <Text variant="subheading">Account type</Text>
                <Text variant="caption" color="textMuted">
                  Faculty get university-wide analytics; Staff see analytics for their own events.
                </Text>
                {action?.kind === 'type' ? (
                  prompt('type')
                ) : (
                  <Button
                    label={`Switch to ${m.accountType === 'faculty' ? 'Staff' : 'Faculty'}…`}
                    variant="outline"
                    onPress={() => start({ kind: 'type' })}
                  />
                )}
              </View>
            </Card>
          ) : null}

          <ActiveAlumCard member={m} timeZone={tz} onChanged={data.reload} />

          {m.verificationStatus === 'verified' ? (
            <Card>
              <View style={{ gap: spacing.sm }}>
                <Text variant="subheading">Extra access</Text>
                <Text variant="caption" color="textMuted">
                  Give one person a permission their account type doesn’t include, for example
                  letting a Faculty member review Active Member applications.
                </Text>
                {m.grants.length === 0 ? <Text color="textMuted">None.</Text> : null}
                {m.grants.map((g) => (
                  <View key={g.id} style={{ gap: spacing.xs }}>
                    <Text variant="bodyStrong">{grantLabel(g.permission)}</Text>
                    <Text variant="caption" color="textMuted">
                      Since {day(g.grantedAt)}
                      {g.expiresAt ? ` · ends ${day(g.expiresAt)}` : ' · no end date'}
                      {g.grantedBy ? ` · by ${g.grantedBy}` : ''}
                    </Text>
                    {action?.kind === 'revoke' && action.grantId === g.id ? (
                      prompt('revoke')
                    ) : (
                      <Button
                        label="Remove…"
                        variant="ghost"
                        size="md"
                        fullWidth={false}
                        onPress={() =>
                          start({ kind: 'revoke', grantId: g.id, permission: g.permission })
                        }
                      />
                    )}
                  </View>
                ))}
                {action?.kind === 'grant' ? (
                  prompt('grant')
                ) : pickGrant ? (
                  <View style={{ gap: spacing.sm }}>
                    <Text variant="bodyStrong">{grantLabel(pickGrant)}</Text>
                    <Text variant="caption" color="textMuted">
                      {GRANT_LABELS[pickGrant]?.hint}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                      {GRANT_LENGTHS.map((l) => (
                        <Chip
                          key={l.label}
                          role="radio"
                          label={l.label}
                          selected={grantDays === l.days}
                          onPress={() => setGrantDays(l.days)}
                        />
                      ))}
                    </View>
                    <Button
                      label="Continue"
                      onPress={() =>
                        start({ kind: 'grant', permission: pickGrant, days: grantDays })
                      }
                    />
                    <Button label="Cancel" variant="ghost" onPress={() => setPickGrant(null)} />
                  </View>
                ) : available.length ? (
                  <View style={{ gap: spacing.xs }}>
                    <Text variant="label">Add access</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                      {available.map((p) => (
                        <Chip
                          key={p}
                          label={grantLabel(p)}
                          selected={false}
                          onPress={() => {
                            setPickGrant(p);
                            setGrantDays(null);
                          }}
                        />
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            </Card>
          ) : null}

          {m.verificationStatus === 'verified' || m.verificationStatus === 'rejected' ? (
            <Card>
              <View style={{ gap: spacing.sm }}>
                <Text variant="subheading">Verification</Text>
                <Text variant="caption" color="textMuted">
                  {m.verificationStatus === 'verified'
                    ? 'Removing verification is an account action for serious or repeated violations: they keep their account but can’t use Get Active until it’s restored.'
                    : 'This account was declined or had its verification removed.'}
                </Text>
                {action?.kind === 'verify' ? (
                  prompt('verify')
                ) : m.verificationStatus === 'verified' ? (
                  <Button
                    label="Remove verification…"
                    variant="danger"
                    disabled={!!m.admin || !!m.owner}
                    onPress={() => start({ kind: 'verify', verified: false })}
                  />
                ) : (
                  <Button
                    label="Restore verification…"
                    variant="outline"
                    onPress={() => start({ kind: 'verify', verified: true })}
                  />
                )}
                {(m.admin || m.owner) && m.verificationStatus === 'verified' ? (
                  <Text variant="caption" color="textMuted">
                    {m.owner
                      ? 'Owners can’t have verification removed.'
                      : 'Remove their admin role first.'}
                  </Text>
                ) : null}
              </View>
            </Card>
          ) : null}
        </>
      )}

      {m.organizations.length ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="subheading">Organizations</Text>
          {m.organizations.map((o) => (
            <Text key={o.id}>
              {o.name} · {o.role}
              {o.status === 'suspended' ? ' · suspended' : ''}
            </Text>
          ))}
        </View>
      ) : null}

      {m.audit ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="subheading">Recent history</Text>
          {m.audit.length === 0 ? <Text color="textMuted">No audit records yet.</Text> : null}
          {m.audit.map((a) => (
            <View key={a.id} style={{ gap: spacing.xxs }}>
              <Text variant="bodyStrong">{auditLabel(a.action)}</Text>
              <Text variant="caption" color="textMuted">
                {day(a.createdAt)}
                {a.actorName ? ` · by ${a.actorName}` : ''}
                {a.reason ? ` · “${a.reason}”` : ''}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}
