import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Input, Notice, Text } from '@/components/ui';
import { useTheme } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** One number with a label (aggregate counts only). */
export function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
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
      <Text variant="heading">{value}</Text>
      {hint ? (
        <Text variant="caption" color="textMuted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  const { spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{children}</View>
  );
}

/** A tappable row that opens another screen, with an optional count badge. */
export function NavRow({
  icon,
  label,
  hint,
  count,
  onPress,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  count?: number | null;
  onPress: () => void;
}) {
  const { colors, radius, spacing, palette } = useTheme();
  const urgent = typeof count === 'number' && count > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}${typeof count === 'number' ? `, ${count} waiting` : ''}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        padding: spacing.md,
        minHeight: 56,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <Ionicons name={icon} size={22} color={colors.primary} />
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <Text variant="bodyStrong">{label}</Text>
        {hint ? (
          <Text variant="caption" color="textMuted">
            {hint}
          </Text>
        ) : null}
      </View>
      {typeof count === 'number' ? (
        <View
          style={{
            minWidth: 32,
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xxs,
            borderRadius: radius.lg,
            alignItems: 'center',
            backgroundColor: urgent ? colors.primary : colors.surfaceAlt,
          }}
        >
          <Text variant="label" style={urgent ? { color: palette.neutral[0] } : undefined}>
            {count}
          </Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

export interface TrendBar {
  label: string;
  value: number;
}

/** Simple bar chart (no chart library): one bar per week or month, brand red. */
export function TrendChart({ bars, height = 120 }: { bars: TrendBar[]; height?: number }) {
  const { colors, spacing } = useTheme();
  const max = Math.max(1, ...bars.map((b) => b.value));
  const total = bars.reduce((s, b) => s + b.value, 0);
  return (
    <View
      accessible
      accessibilityLabel={`Trend: ${bars.map((b) => `${b.label} ${b.value}`).join(', ')}`}
      style={{ gap: spacing.xs }}
    >
      <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
        {bars.map((b, i) => (
          <View key={`${b.label}-${i}`} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            {b.value > 0 ? (
              <Text variant="caption" color="textMuted" style={{ fontSize: 10 }}>
                {b.value}
              </Text>
            ) : null}
            <View
              style={{
                width: '100%',
                height: Math.max(2, Math.round((b.value / max) * (height - 18))),
                borderTopLeftRadius: 3,
                borderTopRightRadius: 3,
                backgroundColor: b.value > 0 ? colors.primary : colors.border,
              }}
            />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text variant="caption" color="textMuted">
          {bars[0]?.label ?? ''}
        </Text>
        <Text variant="caption" color="textMuted">
          {bars[bars.length - 1]?.label ?? ''}
        </Text>
      </View>
      {total === 0 ? (
        <Text variant="caption" color="textMuted">
          Nothing recorded in this window yet.
        </Text>
      ) : null}
    </View>
  );
}

/** Inline "why?" box used before every audited admin action. */
export function ReasonPrompt({
  label,
  confirmLabel,
  danger,
  busy,
  error,
  value,
  onChange,
  onConfirm,
  onCancel,
}: {
  label: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  error: string | null;
  value: string;
  onChange: (v: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { spacing } = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <Input label={label} value={value} onChangeText={onChange} maxLength={300} />
      {error ? <Notice tone="error" message={error} /> : null}
      <Button
        label={confirmLabel}
        variant={danger ? 'danger' : 'primary'}
        loading={busy}
        disabled={value.trim().length < 3}
        onPress={onConfirm}
      />
      <Button label="Cancel" variant="ghost" onPress={onCancel} />
    </View>
  );
}
