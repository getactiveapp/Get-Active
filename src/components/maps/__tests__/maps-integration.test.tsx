import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';

import CheckInAreaScreen from '@/app/events/[id]/check-in-area';
import {
  CampusMapView,
  LocationMapPreview,
  LocationPinPicker,
  externalMapsUrl,
  regionForPoint,
  regionForPoints,
} from '@/components/maps';
import { NearbyUniversitiesList } from '@/components/next-door/nearby-list';
import { YardListingForm } from '@/components/yard/listing-form';
import { emptyEventForm, validateEventForm } from '@/features/events';
import { listingColumns, type ListingDraft } from '@/features/yard';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '@/theme';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    back: (...args: unknown[]) => mockBack(...args),
  },
  useLocalSearchParams: () => ({ id: 'ev-1' }),
}));

jest.mock('@/features/events', () => {
  const actual = jest.requireActual<typeof import('@/features/events')>('@/features/events');
  return {
    ...actual,
    useCampus: () => ({
      loading: false,
      profile: { id: 'user-1', university_id: 'uni-1' },
      university: {
        id: 'uni-1',
        name: 'Central State University',
        latitude: 39.716727,
        longitude: -83.879095,
        yard_boundary_m: 2000,
      },
      timeZone: 'America/New_York',
    }),
    getEvent: jest.fn(async () => ({
      id: 'ev-1',
      university_id: 'uni-1',
      created_by: 'user-1',
      organization_id: null,
      title: 'Homecoming Pep Rally',
      location_name: 'Student Center Lawn',
      location_address: '1400 Brush Row Rd, Wilberforce, OH',
      location_latitude: 39.7168,
      location_longitude: -83.8792,
    })),
  };
});

jest.mock('@/features/next-door', () => {
  const actual = jest.requireActual<typeof import('@/features/next-door')>('@/features/next-door');
  return {
    ...actual,
    listNearbyUniversities: jest.fn(async () => [
      {
        id: 'school-1',
        name: 'Wilberforce University',
        city: 'Wilberforce',
        state: 'OH',
        latitude: 39.7075,
        longitude: -83.88056,
        website_url: 'https://wilberforce.edu',
        linked_university_id: null,
        on_get_active: true,
        distance_miles: 0.6,
        event_count: 3,
      },
      {
        id: 'school-2',
        name: 'Cedarville University',
        city: 'Cedarville',
        state: 'OH',
        latitude: 39.7484,
        longitude: -83.8132,
        website_url: null,
        linked_university_id: null,
        on_get_active: false,
        distance_miles: 4.1,
        event_count: 1,
      },
    ]),
  };
});

jest.mock('@/features/attendance', () => {
  const actual =
    jest.requireActual<typeof import('@/features/attendance')>('@/features/attendance');
  return {
    ...actual,
    getGeofence: jest.fn(async () => ({
      event_id: 'ev-1',
      university_id: 'uni-1',
      latitude: 39.71673,
      longitude: -83.8791,
      radius_m: 100,
      opens_minutes_before: 15,
    })),
    saveGeofence: jest.fn(async () => undefined),
    removeGeofence: jest.fn(async () => undefined),
  };
});

jest.mock('@/features/organizations', () => ({
  myOrganizations: jest.fn(async () => []),
}));

jest.mock('@/features/rbac', () => ({
  usePermissions: () => ({
    permissions: new Set(['events.manage_own', 'events.manage_any']),
  }),
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

function wrap(ui: React.ReactElement) {
  return (
    <SafeAreaProvider initialMetrics={initialMetrics}>
      <ThemeProvider scheme="light">{ui}</ThemeProvider>
    </SafeAreaProvider>
  );
}

describe('Native maps helpers', () => {
  it('builds Apple Maps URLs on iOS and geo URLs on Android', () => {
    const pt = { latitude: 39.716727, longitude: -83.879095 };
    expect(externalMapsUrl(pt, 'Student Center', 'ios')).toBe(
      'https://maps.apple.com/?ll=39.716727,-83.879095&q=Student%20Center',
    );
    expect(externalMapsUrl(pt, 'Student Center', 'android')).toBe(
      'geo:39.716727,-83.879095?q=39.716727,-83.879095(Student%20Center)',
    );
  });

  it('computes regions for single points and multi-school bounds', () => {
    const r = regionForPoint({ latitude: 39.716727, longitude: -83.879095 }, 100);
    expect(r.latitude).toBeCloseTo(39.716727, 4);
    expect(r.latitudeDelta).toBeGreaterThan(0.002);

    const multi = regionForPoints([
      { latitude: 39.7075, longitude: -83.88056 },
      { latitude: 39.7484, longitude: -83.8132 },
    ]);
    expect(multi.latitude).toBeCloseTo((39.7075 + 39.7484) / 2, 3);
    expect(multi.longitudeDelta).toBeGreaterThan(0.05);
  });
});

describe('LocationMapPreview', () => {
  it('renders pin, radius circle, label, and opens native maps', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
    const { getByTestId, getByText } = await render(
      wrap(
        <LocationMapPreview
          point={{ latitude: 39.716727, longitude: -83.879095 }}
          label="Student Center"
          subtitle="1400 Brush Row Rd"
          radiusM={75}
        />,
      ),
    );

    expect(getByTestId('location-map-preview-map')).toBeTruthy();
    expect(getByTestId('location-map-preview-marker')).toBeTruthy();
    expect(getByTestId('location-map-radius-circle')).toBeTruthy();
    expect(getByText('Student Center')).toBeTruthy();
    expect(getByText('1400 Brush Row Rd')).toBeTruthy();

    await fireEvent.press(getByText('Open in Maps'));
    expect(openSpy).toHaveBeenCalled();
    openSpy.mockRestore();
  });
});

describe('LocationPinPicker', () => {
  it('drops a pin on map press, drags pin, warns when outside boundary, and clears pin', async () => {
    const onChange = jest.fn();
    const { getByTestId, getByText, rerender } = await render(
      wrap(
        <LocationPinPicker
          value={null}
          campus={{ latitude: 39.716727, longitude: -83.879095 }}
          boundaryM={2000}
          radiusM={100}
          allowClear
          onChange={onChange}
        />,
      ),
    );

    await fireEvent(getByTestId('location-pin-picker-map'), 'press', {
      nativeEvent: { coordinate: { latitude: 39.717, longitude: -83.879 } },
    });
    expect(onChange).toHaveBeenCalledWith(
      { latitude: 39.717, longitude: -83.879 },
      { accuracy: null },
    );

    await rerender(
      wrap(
        <LocationPinPicker
          value={{ latitude: 40.5, longitude: -83.879 }}
          campus={{ latitude: 39.716727, longitude: -83.879095 }}
          boundaryM={2000}
          radiusM={100}
          allowClear
          onChange={onChange}
        />,
      ),
    );

    expect(getByTestId('location-pin-picker-marker')).toBeTruthy();
    expect(getByTestId('location-pin-picker-radius')).toBeTruthy();
    expect(getByText(/outside the 2.0 km campus boundary/i)).toBeTruthy();

    await fireEvent(getByTestId('location-pin-picker-marker'), 'dragEnd', {
      nativeEvent: { coordinate: { latitude: 39.7168, longitude: -83.8791 } },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      { latitude: 39.7168, longitude: -83.8791 },
      { accuracy: null },
    );

    await fireEvent.press(getByText('Clear pin'));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe('Next Door Map / List integration', () => {
  beforeEach(() => {
    mockPush.mockClear();
  });

  it('toggles from List to Map, displays school pins, and opens the selected school', async () => {
    const { getByText, getByTestId } = await render(
      wrap(<NearbyUniversitiesList refreshKey={0} searchOpen={false} canManage={false} />),
    );

    await waitFor(() => {
      expect(getByText('Wilberforce University')).toBeTruthy();
    });

    await fireEvent.press(getByText('Map'));

    await waitFor(() => {
      expect(getByTestId('next-door-map')).toBeTruthy();
      expect(getByTestId('campus-map-marker-school-1')).toBeTruthy();
      expect(getByTestId('campus-map-marker-school-2')).toBeTruthy();
    });

    await fireEvent.press(getByTestId('campus-map-marker-school-2'));
    expect(getByText('Cedarville University')).toBeTruthy();

    await fireEvent.press(getByText('View school events'));
    expect(mockPush).toHaveBeenCalledWith('/next-door/school-2');
  });
});

describe('CampusMapView', () => {
  it('shows empty message when no pins are passed', async () => {
    const { getByText } = await render(
      wrap(<CampusMapView items={[]} emptyMessage="No pins yet." />),
    );
    expect(getByText('No pins yet.')).toBeTruthy();
  });
});

describe('The Yard meetup pin integration', () => {
  it('reveals map pin picker when seller chooses Drop a map pin', async () => {
    const { getByText, getByTestId } = await render(
      wrap(
        <YardListingForm
          listing={null}
          categories={[
            {
              id: 'cat-1',
              slug: 'books',
              name: 'Textbooks',
              kind: 'item',
              sort_order: 1,
              is_active: true,
              created_at: '2026-12-01T00:00:00Z',
              created_by: null,
              university_id: 'uni-1',
            },
          ]}
          spots={[]}
          owner={{ userId: 'user-1', universityId: 'uni-1' }}
        />,
      ),
    );

    await fireEvent.press(getByTestId('yard-listing-advanced-options'));
    await fireEvent.press(getByText('Drop a map pin'));
    expect(getByTestId('yard-listing-meetup-picker')).toBeTruthy();
  });

  it('serializes custom meetup pin coordinates in listingColumns()', () => {
    const draft: ListingDraft = {
      kind: 'item',
      exchangeType: 'sell',
      categoryId: 'cat-1',
      title: 'Calculus Textbook',
      description: 'Clean copy from fall semester.',
      condition: 'good',
      price: '25',
      tradePreference: '',
      serviceTerms: '',
      openingBid: '',
      bidIncrementCents: 100,
      auctionHours: 24,
      meetupSpotId: null,
      meetupPlace: 'Student Center north steps',
      meetupLatitude: 39.7169,
      meetupLongitude: -83.8793,
      photoCount: 1,
    };

    const payload = listingColumns(draft);
    expect(payload.meetup_spot_id).toBeNull();
    expect(payload.meetup_place).toBe('Student Center north steps');
    expect(payload.meetup_latitude).toBe(39.7169);
    expect(payload.meetup_longitude).toBe(-83.8793);
  });
});

describe('Events map & check-in area integration', () => {
  it('includes optional map pin coordinates in validateEventForm()', () => {
    const now = new Date('2026-12-09T18:00:00Z');
    const values = {
      ...emptyEventForm(),
      title: 'Campus Cookout',
      description: 'Food and music on the quad.',
      category: 'social' as const,
      startsAt: new Date('2026-12-10T18:00:00Z'),
      endsAt: new Date('2026-12-10T20:00:00Z'),
      locationName: 'Main Quad',
      locationAddress: '1400 Brush Row Rd, Wilberforce, OH',
      locationLatitude: 39.7168,
      locationLongitude: -83.8792,
    };

    const { errors, fields } = validateEventForm(values, { now });
    expect(errors).toEqual({});
    expect(fields?.location_latitude).toBe(39.7168);
    expect(fields?.location_longitude).toBe(-83.8792);
  });

  it('shows interactive map pin picker on CheckInAreaScreen without exposing raw lat/lng strings', async () => {
    const { getByTestId, queryByText } = await render(wrap(<CheckInAreaScreen />));

    await waitFor(() => {
      expect(getByTestId('check-in-area-pin-picker')).toBeTruthy();
      expect(getByTestId('location-pin-picker-radius')).toBeTruthy();
    });

    // Must not expose raw coordinate pairs to the user
    expect(queryByText(/39.71673/)).toBeNull();
    expect(queryByText(/-83.87910/)).toBeNull();
  });
});
