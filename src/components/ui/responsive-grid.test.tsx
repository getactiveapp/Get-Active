import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text, View } from 'react-native';

import { Card } from '@/components/ui/card';
import { ResponsiveGrid } from '@/components/ui/responsive-grid';
import { ThemeProvider } from '@/theme';

type Node = {
  type: string;
  props: { style?: unknown; testID?: string };
  children: (Node | string)[] | null;
};

async function show(count: number, columns: number) {
  const result = await render(
    <ThemeProvider>
      <ResponsiveGrid columns={columns} gap={8}>
        {Array.from({ length: count }, (_, i) => (
          <Card
            key={i}
            testID={`card-${i}`}
            onPress={i % 2 === 0 ? () => {} : undefined}
            accessibilityLabel={`Item ${i}`}
          >
            <Text>{i}</Text>
          </Card>
        ))}
        {null}
        {false}
      </ResponsiveGrid>
    </ThemeProvider>,
  );
  return result.toJSON() as unknown as Node;
}

function elements(node: Node): Node[] {
  return (node.children ?? []).filter((child): child is Node => typeof child !== 'string');
}

function styleOf(node: Node) {
  return StyleSheet.flatten(node.props.style as never) ?? {};
}

describe('ResponsiveGrid', () => {
  it.each([
    [1, 4],
    [2, 4],
    [3, 4],
    [1, 3],
    [2, 3],
    [1, 2],
  ])(
    'stretches %i item(s) across the full row when %i columns are available',
    async (count, columns) => {
      const root = await show(count, columns);
      const rows = elements(root);
      expect(rows).toHaveLength(1);
      const cells = elements(rows[0]!);
      expect(cells).toHaveLength(count);
      for (const cell of cells) {
        expect(styleOf(cell)).toMatchObject({ flex: 1, minWidth: 0, alignSelf: 'stretch' });
        expect(elements(cell)).toHaveLength(1);
      }
    },
  );

  it('keeps the column count for full rows and expands the last partial row', async () => {
    const root = await show(10, 4);
    const rows = elements(root);
    expect(rows.map((row) => elements(row).length)).toEqual([4, 4, 2]);
    for (const row of rows) {
      expect(styleOf(row)).toMatchObject({ flexDirection: 'row', alignItems: 'stretch', gap: 8 });
      for (const cell of elements(row)) {
        expect(styleOf(cell)).toMatchObject({ flex: 1, minWidth: 0 });
        expect(elements(cell)).toHaveLength(1);
      }
    }
  });

  it('makes pressable and static cards fill the height of their grid cells', async () => {
    await show(3, 4);
    for (let i = 0; i < 3; i++) {
      const card = screen.getByTestId(`card-${i}`);
      expect(StyleSheet.flatten(card.props.style)).toMatchObject({
        flexGrow: 1,
        alignSelf: 'stretch',
      });
    }
  });

  it('leaves phones as a plain vertical stack with natural card heights', async () => {
    const root = await show(3, 1);
    expect(styleOf(root)).toEqual({ gap: 8 });
    const children = elements(root);
    expect(children.map((child) => child.props.testID)).toEqual(['card-0', 'card-1', 'card-2']);
    for (const child of children) {
      expect(styleOf(child).flexGrow).toBeUndefined();
      expect(styleOf(child).alignSelf).toBeUndefined();
    }
  });

  it('does not stretch nested cards and respects an explicit card style', async () => {
    await render(
      <ThemeProvider>
        <ResponsiveGrid columns={2}>
          <Card testID="outer">
            <Card testID="inner">
              <View />
            </Card>
          </Card>
          <Card testID="custom" style={{ flexGrow: 0 }} />
        </ResponsiveGrid>
        <Card testID="standalone" />
      </ThemeProvider>,
    );
    const style = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
    expect(style('outer').flexGrow).toBe(1);
    expect(style('inner').flexGrow).toBeUndefined();
    expect(style('custom').flexGrow).toBe(0);
    expect(style('standalone').flexGrow).toBeUndefined();
  });

  it('renders an empty grid without rows', async () => {
    expect(elements(await show(0, 4))).toHaveLength(0);
  });
});
