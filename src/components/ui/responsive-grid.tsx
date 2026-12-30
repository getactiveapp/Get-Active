import { Children, type ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme';

import { GridCellContext } from './grid-cell-context';

export interface ResponsiveGridProps {
  children: ReactNode;
  /** Number of columns (1 on phones, 2 on tablets, 2–3 on desktop). */
  columns: number;
  /** Gap between rows and columns (defaults to spacing.md). */
  gap?: number;
  style?: ViewStyle;
}

/**
 * Row-chunked flex grid that works identically on iOS, Android, and Web without
 * FlatList numColumns remounts or subpixel percentage rounding issues.
 * When columns <= 1 (phones), renders a plain vertical stack with zero extra wrappers.
 * On wider screens every row, including a short list or the last partial row, fills the full
 * width, and the cards in a row share the same height.
 */
export function ResponsiveGrid({ children, columns, gap, style }: ResponsiveGridProps) {
  const { spacing } = useTheme();
  const gutter = gap ?? spacing.md;
  const requested = Math.max(1, Math.floor(columns));
  const items = Children.toArray(children);

  if (requested <= 1) {
    return <View style={[{ gap: gutter }, style]}>{items}</View>;
  }

  const cols = items.length > 0 ? Math.min(requested, items.length) : requested;
  const rows: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(items.slice(i, i + cols));
  }

  return (
    <View style={[{ gap: gutter }, style]}>
      {rows.map((row, rowIndex) => (
        <View key={rowIndex} style={{ flexDirection: 'row', gap: gutter, alignItems: 'stretch' }}>
          {row.map((child, colIndex) => (
            <View
              key={colIndex}
              style={{
                flex: 1,
                minWidth: 0,
                alignSelf: 'stretch',
                flexDirection: 'column',
                alignItems: 'stretch',
              }}
            >
              <GridCellContext.Provider value={true}>{child}</GridCellContext.Provider>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
