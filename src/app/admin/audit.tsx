import { useState } from 'react';
import { View } from 'react-native';

import { Chip } from '@/components/chip';
import { Button, Card, EmptyState, ErrorState, LoadingState, Screen, Text } from '@/components/ui';
import { AUDIT_CATEGORIES, AUDIT_PAGE_SIZE, auditLabel, listAuditLog } from '@/features/admin';
import { formatEventDay, formatEventTime, useCampus } from '@/features/events';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AuditLogRow } from '@/types/database';

function reasonOf(row: AuditLogRow): string | null {
  const m = row.metadata;
  if (m && typeof m === 'object' && !Array.isArray(m)) {
    const r = m.reason ?? m.note ?? m.review_note;
    if (typeof r === 'string' && r) return r;
  }
  return null;
}

/** Spec §15 "View audit logs", §44: University Admins (audit_log.view, enforced by the RPC). */
export default function AuditLogScreen() {
  const { spacing } = useTheme();
  const campus = useCampus();
  const [category, setCategory] = useState<string | null>(null);
  const [pages, setPages] = useState(1);
  const data = useQuery(
    `audit:${category ?? 'all'}:${pages}`,
    async () => {
      const all: AuditLogRow[] = [];
      let before: number | null = null;
      for (let p = 0; p < pages; p++) {
        const rows = await listAuditLog(category, before);
        all.push(...rows);
        if (rows.length < AUDIT_PAGE_SIZE) break;
        before = rows[rows.length - 1]?.id ?? null;
      }
      return all;
    },
    'We couldn’t load the audit log.',
    { keepPrevious: true },
  );

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload}>
      <Text color="textMuted">
        Every role, access, verification, moderation and settings change at your school.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
        {AUDIT_CATEGORIES.map((c) => (
          <Chip
            key={c.key ?? 'all'}
            role="radio"
            label={c.label}
            selected={c.key === category}
            onPress={() => {
              setCategory(c.key);
              setPages(1);
            }}
          />
        ))}
      </View>
      {data.status === 'idle' || data.status === 'loading' || campus.loading ? (
        <LoadingState />
      ) : data.status === 'error' ? (
        <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
      ) : data.data.length === 0 ? (
        <EmptyState icon="document-text-outline" title="Nothing recorded yet" />
      ) : (
        <>
          {data.data.map((row) => {
            const at = new Date(row.created_at);
            const reason = reasonOf(row);
            return (
              <Card key={row.id}>
                <View style={{ gap: spacing.xxs }}>
                  <Text variant="bodyStrong">{auditLabel(row.action)}</Text>
                  {row.subject_name ? <Text>{row.subject_name}</Text> : null}
                  {reason ? <Text color="textMuted">“{reason}”</Text> : null}
                  <Text variant="caption" color="textMuted">
                    {formatEventDay(at, campus.timeZone)}, {formatEventTime(at, campus.timeZone)}
                    {row.actor_name ? ` · by ${row.actor_name}` : ' · automatic'}
                  </Text>
                </View>
              </Card>
            );
          })}
          {data.data.length >= pages * AUDIT_PAGE_SIZE ? (
            <Button label="Show older" variant="outline" onPress={() => setPages((p) => p + 1)} />
          ) : null}
        </>
      )}
    </Screen>
  );
}
