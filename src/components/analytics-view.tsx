import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Card, Text } from '@/components/ui';
import { formatEventDay } from '@/features/events';
import { formatRate, showUpRate, type CreatorAnalytics } from '@/features/organizations';
import { useTheme } from '@/theme';

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const { colors, radius, spacing } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}${hint ? `, ${hint}` : ''}`}
      style={{
        flexBasis: '47%',
        flexGrow: 1,
        padding: spacing.md,
        borderRadius: radius.md,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        gap: spacing.xxs,
      }}
    >
      <Text variant="caption" color="textMuted">
        {label}
      </Text>
      <Text variant="title">{value}</Text>
      {hint ? (
        <Text variant="caption" color="textMuted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export interface AnalyticsViewProps {
  data: CreatorAnalytics;
  timeZone: string;
}

/** Creator analytics: aggregate counts only, never who registered or checked in. */
export function AnalyticsView({ data, timeZone }: AnalyticsViewProps) {
  const { colors, spacing } = useTheme();
  const rate = showUpRate(data.pastRegistrations, data.pastCheckIns);
  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Stat
          label="Events"
          value={String(data.eventsPublished)}
          hint={`${data.eventsUpcoming} upcoming · ${data.eventsPast} past`}
        />
        <Stat label="Registrations" value={String(data.registrations)} hint="Going or registered" />
        <Stat
          label="Check-ins"
          value={String(data.checkIns)}
          hint={
            data.pendingCheckIns
              ? `${data.pendingCheckIns} waiting for review`
              : 'Verified I’m Here'
          }
        />
        <Stat label="Show-up rate" value={formatRate(rate)} hint="Past events: check-ins ÷ going" />
        <Stat label="Posts" value={String(data.posts)} hint={`${data.posts30d} in 30 days`} />
      </View>
      {data.hypeManTips.length ? (
        <Card>
          <View style={{ gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Ionicons name="chatbubble-ellipses" size={22} color={colors.primary} />
              <Text variant="subheading">HYPE MAN tips</Text>
            </View>
            {data.hypeManTips.map((t, i) => (
              <View
                key={`${t.topic}-${i}`}
                style={{ flexDirection: 'row', gap: spacing.sm }}
                accessible
                accessibilityLabel={`HYPE MAN tip: ${t.tip}`}
              >
                <Text style={{ color: colors.primary }}>•</Text>
                <Text style={{ flex: 1 }}>{t.tip}</Text>
              </View>
            ))}
            <Text variant="caption" color="textMuted">
              Based on your numbers above. These are rule-based tips from Get Active’s database.
            </Text>
          </View>
        </Card>
      ) : null}
      {data.eventsCancelled ? (
        <Text variant="caption" color="textMuted">
          {data.eventsCancelled} cancelled{' '}
          {data.eventsCancelled === 1 ? 'event isn’t' : 'events aren’t'} counted.
        </Text>
      ) : null}
      <View style={{ gap: spacing.sm }}>
        <Text variant="subheading">By event</Text>
        {data.events.length === 0 ? (
          <Text color="textMuted">No published events yet.</Text>
        ) : (
          data.events.map((e) => {
            const eventRate = e.ended ? showUpRate(e.registrations, e.checkIns) : null;
            return (
              <Pressable
                key={e.id}
                accessibilityRole="button"
                accessibilityLabel={`${e.title}: ${e.registrations} going, ${e.checkIns} checked in`}
                onPress={() => router.push(`/events/${e.id}`)}
              >
                <Card>
                  <View style={{ gap: spacing.xxs }}>
                    <Text variant="bodyStrong" numberOfLines={2}>
                      {e.title}
                    </Text>
                    <Text variant="caption" color="textMuted">
                      {e.startsAt ? formatEventDay(new Date(e.startsAt), timeZone) : ''}
                      {e.status === 'cancelled'
                        ? ' · Cancelled'
                        : e.ended
                          ? ' · Ended'
                          : ' · Upcoming'}
                    </Text>
                    <Text
                      style={{ color: e.status === 'cancelled' ? colors.textMuted : colors.text }}
                    >
                      {e.registrations} going
                      {e.capacity ? ` of ${e.capacity}` : ''} · {e.checkIns} checked in
                      {e.pendingCheckIns ? ` · ${e.pendingCheckIns} pending` : ''}
                      {e.ended && e.status !== 'cancelled'
                        ? ` · ${formatRate(eventRate)} showed up`
                        : ''}
                    </Text>
                  </View>
                </Card>
              </Pressable>
            );
          })
        )}
      </View>
      <Text variant="caption" color="textMuted">
        Counts only. Names and locations of people who registered or checked in aren’t shown here.
        University-wide dashboards come in a later phase.
      </Text>
    </View>
  );
}
