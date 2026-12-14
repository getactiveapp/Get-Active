import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Chip } from '@/components/chip';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Notice,
  Screen,
  Text,
} from '@/components/ui';
import {
  INDUSTRIES,
  NETWORK_PAGE_SIZE,
  fetchAlumniNetwork,
  industryLabel,
  studySummary,
  workSummary,
  type IndustryKey,
} from '@/features/alumni';
import { useQuery } from '@/lib/use-query';
import { useTheme } from '@/theme';
import type { AlumniNetworkRow } from '@/types/database';

/**
 * Spec §14 "enhanced alumni engagement": the opt-in Alumni Network. Only alumni who chose to
 * be listed appear, only to verified alumni and admins of the same school (enforced by
 * alumni_network()). No messaging, no following.
 */
export default function AlumniNetworkScreen() {
  const { spacing } = useTheme();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [yearText, setYearText] = useState('');
  const [classYear, setClassYear] = useState<number | null>(null);
  const [industry, setIndustry] = useState<IndustryKey | null>(null);
  const [pages, setPages] = useState(1);
  const data = useQuery(
    `alumni-network:${query}:${classYear ?? ''}:${industry ?? ''}:${pages}`,
    async () => {
      const all: AlumniNetworkRow[] = [];
      for (let p = 0; p < pages; p++) {
        all.push(
          ...(await fetchAlumniNetwork({
            search: query,
            classYear,
            industry,
            offset: p * NETWORK_PAGE_SIZE,
          })),
        );
      }
      return all;
    },
    'We couldn’t load the Alumni Network.',
    { keepPrevious: true },
  );
  const total = data.status === 'ready' ? Number(data.data[0]?.total_count ?? 0) : 0;

  function applyYear(text: string) {
    const digits = text.replace(/[^0-9]/g, '').slice(0, 4);
    setYearText(digits);
    setPages(1);
    setClassYear(digits.length === 4 ? Number(digits) : null);
  }

  return (
    <Screen edges={['left', 'right']} refreshing={false} onRefresh={data.reload} keyboardAware>
      <Notice message="Only alumni who chose to be listed appear here. There’s no messaging or following: meet up at alumni events." />
      <Input
        label="Search by name, major, work or city"
        value={search}
        onChangeText={setSearch}
        returnKeyType="search"
        maxLength={80}
        onSubmitEditing={() => {
          setPages(1);
          setQuery(search);
        }}
      />
      <Input
        label="Class year"
        value={yearText}
        onChangeText={applyYear}
        placeholder="Any"
        keyboardType="number-pad"
        maxLength={4}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
          <Chip
            role="radio"
            label="All industries"
            selected={industry === null}
            onPress={() => {
              setIndustry(null);
              setPages(1);
            }}
          />
          {INDUSTRIES.map((i) => (
            <Chip
              key={i.key}
              role="radio"
              label={i.label}
              selected={industry === i.key}
              onPress={() => {
                setIndustry(i.key);
                setPages(1);
              }}
            />
          ))}
        </View>
      </ScrollView>
      {data.status === 'idle' || data.status === 'loading' ? (
        <LoadingState />
      ) : data.status === 'error' ? (
        <ErrorState message={data.message} retry={{ label: 'Try again', onPress: data.reload }} />
      ) : data.data.length === 0 ? (
        <EmptyState
          icon="people-outline"
          title="No one here yet"
          message={
            query || classYear || industry
              ? 'Try a different search or filter.'
              : 'Alumni who turn on “Show me in the Alumni Network” in their alumni profile appear here.'
          }
        />
      ) : (
        <>
          <Text variant="caption" color="textMuted">
            {total} {total === 1 ? 'alum' : 'alumni'}
          </Text>
          {data.data.map((m) => (
            <AlumniCard key={m.user_id} m={m} />
          ))}
          {data.data.length < total ? (
            <Button label="Show more" variant="outline" onPress={() => setPages((p) => p + 1)} />
          ) : null}
        </>
      )}
    </Screen>
  );
}

function AlumniCard({ m }: { m: AlumniNetworkRow }) {
  const { colors, radius, spacing } = useTheme();
  const study = studySummary(m.degree, m.major);
  const work = workSummary(m.position, m.employer);
  const industry = industryLabel(m.industry);
  return (
    <View
      accessible
      accessibilityLabel={[
        m.display_name,
        m.graduation_year ? `Class of ${m.graduation_year}` : null,
        study,
        work,
        m.current_city,
      ]
        .filter(Boolean)
        .join(', ')}
      style={{
        flexDirection: 'row',
        gap: spacing.md,
        padding: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <Avatar path={m.avatar_path} name={m.display_name} size={52} />
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <View
          style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs }}
        >
          <Text variant="bodyStrong">{m.display_name || 'Alum'}</Text>
          {m.is_me ? <Badge label="You" tone="neutral" /> : null}
          {m.account_type === 'active_alum' ? <Badge label="Active Alum" tone="brand" /> : null}
        </View>
        {m.graduation_year ? (
          <Text variant="caption" color="textMuted">
            Class of {m.graduation_year}
            {study ? ` · ${study}` : ''}
          </Text>
        ) : study ? (
          <Text variant="caption" color="textMuted">
            {study}
          </Text>
        ) : null}
        {work ? <Text variant="caption">{work}</Text> : null}
        {m.current_city || industry ? (
          <Text variant="caption" color="textMuted">
            {[m.current_city, industry].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
