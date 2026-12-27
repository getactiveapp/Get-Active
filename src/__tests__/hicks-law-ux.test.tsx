import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Chip } from '@/components/chip';
import { EventForm } from '@/components/event-form';
import { InterestFilterSheet } from '@/components/interest-filter-sheet';
import { Button, CollapsibleSection, EmptyState, ListGroup, ListRow, Text } from '@/components/ui';
import { YardListingForm } from '@/components/yard/listing-form';
import { emptyEventForm } from '@/features/events';
import { ThemeProvider, darkColors, lightColors } from '@/theme';
import type { YardCategory, YardListing } from '@/types/database';

jest.mock('@/features/events', () => {
  const actual = jest.requireActual<typeof import('@/features/events')>('@/features/events');
  return {
    ...actual,
    useCampus: () => ({
      loading: false,
      profile: { id: 'u1', university_id: 'csu' },
      university: { id: 'csu', name: 'Central State', latitude: 39.7168, longitude: -83.8792 },
      timeZone: 'America/New_York',
    }),
  };
});

describe('Hick’s Law UX primitives & behaviors', () => {
  it('CollapsibleSection stays collapsed until tapped and auto-expands on defaultExpanded', async () => {
    const { rerender } = await render(
      <ThemeProvider scheme="light">
        <CollapsibleSection title="Advanced options" subtitle="Optional fields">
          <Text>Hidden field</Text>
        </CollapsibleSection>
      </ThemeProvider>,
    );

    expect(screen.queryByText('Hidden field')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Advanced options' }));
    expect(screen.getByText('Hidden field')).toBeTruthy();

    await rerender(
      <ThemeProvider scheme="light">
        <CollapsibleSection key="auto" title="Auto open" defaultExpanded>
          <Text>Visible by default</Text>
        </CollapsibleSection>
      </ThemeProvider>,
    );
    expect(screen.getByText('Visible by default')).toBeTruthy();
  });

  it('ListGroup and ListRow render grouped navigation rows and invoke onPress', async () => {
    const onEvents = jest.fn();
    const onOrgs = jest.fn();
    await render(
      <ThemeProvider scheme="light">
        <ListGroup title="Activity">
          <ListRow label="Your events" icon="calendar-outline" onPress={onEvents} />
          <ListRow label="Organizations" icon="people-outline" onPress={onOrgs} />
        </ListGroup>
      </ThemeProvider>,
    );

    expect(screen.getByText('Activity')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Your events' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Organizations' }));
    expect(onEvents).toHaveBeenCalledTimes(1);
    expect(onOrgs).toHaveBeenCalledTimes(1);
  });

  it('Button danger variant uses outline styling instead of solid fill in light and dark modes', async () => {
    const { rerender } = await render(
      <ThemeProvider scheme="light">
        <Button label="Delete listing" variant="danger" onPress={() => {}} />
      </ThemeProvider>,
    );
    const lightBtn = screen.getByRole('button', { name: 'Delete listing' });
    const lightStyle =
      typeof lightBtn.props.style === 'function'
        ? lightBtn.props.style({ pressed: false })
        : lightBtn.props.style;
    const flatLight = Object.assign({}, ...(Array.isArray(lightStyle) ? lightStyle : [lightStyle]));
    expect(flatLight.backgroundColor).toBe('transparent');
    expect(flatLight.borderColor).toBe(lightColors.danger);

    await rerender(
      <ThemeProvider scheme="dark">
        <Button label="Delete listing" variant="danger" onPress={() => {}} />
      </ThemeProvider>,
    );
    const darkBtn = screen.getByRole('button', { name: 'Delete listing' });
    const darkStyle =
      typeof darkBtn.props.style === 'function'
        ? darkBtn.props.style({ pressed: false })
        : darkBtn.props.style;
    const flatDark = Object.assign({}, ...(Array.isArray(darkStyle) ? darkStyle : [darkStyle]));
    expect(flatDark.backgroundColor).toBe('transparent');
    expect(flatDark.borderColor).toBe(darkColors.danger);
  });

  it('Chip selected state uses soft red tint instead of solid primary red', async () => {
    await render(
      <ThemeProvider scheme="light">
        <Chip label="Sports" selected onPress={() => {}} />
      </ThemeProvider>,
    );
    const chip = screen.getByRole('checkbox', { name: 'Sports' });
    const style =
      typeof chip.props.style === 'function'
        ? chip.props.style({ pressed: false })
        : chip.props.style;
    const flat = Object.assign({}, ...(Array.isArray(style) ? style : [style]));
    expect(flat.backgroundColor).toBe(lightColors.brandSoft);
    expect(flat.borderColor).toBe(lightColors.brand);
  });

  it('EmptyState action renders as solid primary CTA', async () => {
    const onPress = jest.fn();
    await render(
      <ThemeProvider scheme="light">
        <EmptyState
          title="No listings yet"
          message="Be the first to list something."
          action={{ label: 'New listing', onPress }}
        />
      </ThemeProvider>,
    );
    const btn = screen.getByRole('button', { name: 'New listing' });
    const style =
      typeof btn.props.style === 'function' ? btn.props.style({ pressed: false }) : btn.props.style;
    const flat = Object.assign({}, ...(Array.isArray(style) ? style : [style]));
    expect(flat.backgroundColor).toBe(lightColors.primary);
    await fireEvent.press(btn);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('EventForm collapses Advanced options on create and auto-expands when editing with optional fields', async () => {
    const { rerender } = await render(
      <ThemeProvider scheme="light">
        <EventForm
          initial={emptyEventForm()}
          hostKind="university"
          interests={[]}
          timeZone="America/New_York"
          saving={false}
          error={null}
          onSubmit={() => {}}
        />
      </ThemeProvider>,
    );

    expect(screen.queryByLabelText('Ticket link (optional)')).toBeNull();
    await fireEvent.press(screen.getByTestId('event-form-advanced-options'));
    expect(screen.getByLabelText('Ticket link (optional)')).toBeTruthy();

    await rerender(
      <ThemeProvider scheme="light">
        <EventForm
          key="edit"
          initial={{ ...emptyEventForm(), ticketUrl: 'https://example.com/tickets' }}
          hostKind="university"
          interests={[]}
          timeZone="America/New_York"
          saving={false}
          error={null}
          onSubmit={() => {}}
        />
      </ThemeProvider>,
    );
    expect(screen.getByLabelText('Ticket link (optional)')).toBeTruthy();
  });

  it('YardListingForm collapses Advanced options on create and auto-expands on edit when meetup spot is set', async () => {
    const categories: YardCategory[] = [
      {
        id: 'cat-1',
        kind: 'item',
        name: 'Textbooks',
        slug: 'textbooks',
        sort_order: 1,
        is_active: true,
        created_at: '',
        university_id: null,
        created_by: null,
      },
    ];
    const { rerender } = await render(
      <ThemeProvider scheme="light">
        <YardListingForm
          listing={null}
          categories={categories}
          spots={[]}
          owner={{ userId: 'u1', universityId: 'csu' }}
        />
      </ThemeProvider>,
    );

    expect(screen.queryByText('Suggested meetup spot (optional)')).toBeNull();
    await fireEvent.press(screen.getByTestId('yard-listing-advanced-options'));
    expect(screen.getByText('Suggested meetup spot (optional)')).toBeTruthy();

    const existing = {
      id: 'l1',
      kind: 'item',
      exchange_type: 'sell',
      category_id: 'cat-1',
      title: 'Hoodie',
      description: 'Red campus hoodie',
      condition: 'good',
      price_cents: 2500,
      trade_preference: null,
      service_terms: null,
      opening_bid_cents: null,
      bid_increment_cents: 100,
      auction_ends_at: null,
      meetup_spot_id: 'spot-1',
      meetup_place: null,
      meetup_latitude: null,
      meetup_longitude: null,
      photo_paths: ['p1.jpg'],
    } as unknown as YardListing;

    await rerender(
      <ThemeProvider scheme="light">
        <YardListingForm
          key="edit"
          listing={existing}
          categories={categories}
          spots={[]}
          owner={{ userId: 'u1', universityId: 'csu' }}
        />
      </ThemeProvider>,
    );
    expect(screen.getByText('Suggested meetup spot (optional)')).toBeTruthy();
  });

  it('InterestFilterSheet renders More filters and clears all filters together', async () => {
    const onChange = jest.fn();
    const onDateWindowChange = jest.fn();
    const onSortChange = jest.fn();
    const onViewModeChange = jest.fn();
    const onResetAll = jest.fn();

    await render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 44, left: 0, right: 0, bottom: 34 },
        }}
      >
        <ThemeProvider scheme="light">
          <InterestFilterSheet
            visible
            interests={[]}
            error={null}
            selected={['basketball']}
            onChange={onChange}
            onClose={() => {}}
            onEditInterests={() => {}}
            moreFilters={{
              dateWindow: 'week',
              onDateWindowChange,
              sort: 'popular',
              onSortChange,
              viewMode: 'map',
              onViewModeChange,
              onResetAll,
            }}
          />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    expect(screen.getByText('More filters')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith([]);
    expect(onResetAll).toHaveBeenCalledTimes(1);
  });
});
