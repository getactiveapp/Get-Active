import { useContext } from 'react';
import { Pressable, StyleSheet, View, type ViewProps } from 'react-native';

import { useTheme } from '@/theme';

import { GridCellContext } from './grid-cell-context';

export interface CardProps extends ViewProps {
  /** Makes the whole card a button. */
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Optional accent stripe (category / status color). */
  accentColor?: string;
}

export function Card({
  onPress,
  accentColor,
  style,
  children,
  accessibilityLabel,
  ...rest
}: CardProps) {
  const { colors, radius, spacing } = useTheme();
  const fillCell = useContext(GridCellContext);
  const base = [
    styles.card,
    {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radius.lg,
      padding: spacing.lg,
      borderLeftWidth: accentColor ? 4 : StyleSheet.hairlineWidth,
      borderLeftColor: accentColor ?? colors.border,
    },
    fillCell && styles.fillCell,
    style,
  ];

  // Only the outermost card fills the cell; cards nested inside it keep their own size.
  const content = fillCell ? (
    <GridCellContext.Provider value={false}>{children}</GridCellContext.Provider>
  ) : (
    children
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}
        {...rest}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View style={base} accessibilityLabel={accessibilityLabel} {...rest}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth },
  // flexGrow keeps the card's natural height while it grows to match taller cards in its row.
  fillCell: { flexGrow: 1, alignSelf: 'stretch' },
});
