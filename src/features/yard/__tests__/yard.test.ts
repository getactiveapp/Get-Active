import { describe, expect, it } from '@jest/globals';

import {
  EXCHANGES_FOR,
  YARD_REPORT_REASONS,
  arrivalMessage,
  arrivalWindow,
  formatMoney,
  listingColumns,
  minimumBid,
  parseMoney,
  priceLine,
  timeLeft,
  validateAppeal,
  validateListing,
  validateOfferText,
  validateYardReport,
  type ListingDraft,
} from '../form';

const base: ListingDraft = {
  kind: 'item',
  exchangeType: 'sell',
  categoryId: 'cat',
  title: 'Calculus textbook',
  description: 'Eighth edition, a few highlights.',
  condition: 'good',
  price: '25',
  tradePreference: '',
  serviceTerms: '',
  openingBid: '',
  bidIncrementCents: 100,
  auctionHours: 72,
  meetupSpotId: null,
  photoCount: 1,
};

describe('money', () => {
  it('formats and parses dollars', () => {
    expect(formatMoney(2500)).toBe('$25');
    expect(formatMoney(1250)).toBe('$12.50');
    expect(formatMoney(1_000_000)).toBe('$10,000');
    expect(parseMoney('$25')).toBe(2500);
    expect(parseMoney('12.5')).toBe(1250);
    expect(parseMoney('1,000')).toBe(100000);
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('1.234')).toBeNull();
  });
  it('summarizes each exchange type', () => {
    expect(priceLine({ exchange_type: 'sell', price_cents: 2500 })).toBe('$25');
    expect(priceLine({ exchange_type: 'free', price_cents: null })).toBe('Free');
    expect(priceLine({ exchange_type: 'auction', price_cents: null, opening_bid_cents: 500 })).toBe(
      'Opens at $5',
    );
    expect(
      priceLine({
        exchange_type: 'auction',
        price_cents: null,
        current_bid_cents: 3000,
        opening_bid_cents: 500,
      }),
    ).toBe('$30 bid');
    expect(
      priceLine({
        exchange_type: 'service_exchange',
        price_cents: null,
        trade_preference: 'graphic design',
      }),
    ).toBe('Trade for graphic design');
  });
  it('mirrors the server’s minimum bid', () => {
    expect(
      minimumBid({ current_bid_cents: null, opening_bid_cents: 500, bid_increment_cents: 100 }),
    ).toBe(500);
    expect(
      minimumBid({ current_bid_cents: 3000, opening_bid_cents: 500, bid_increment_cents: 500 }),
    ).toBe(3500);
  });
  it('shows the time left', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    expect(timeLeft('2026-12-08T11:00:00Z', now)).toBe('Ended');
    expect(timeLeft('2026-12-08T12:35:00Z', now)).toBe('35m left');
    expect(timeLeft('2026-12-08T15:10:00Z', now)).toBe('3h 10m left');
    expect(timeLeft('2026-12-10T16:00:00Z', now)).toBe('2d 4h left');
  });
});

describe('validateListing', () => {
  it('accepts a complete sale', () => {
    expect(validateListing(base)).toEqual({});
  });
  it('requires a photo, condition and price for items', () => {
    const e = validateListing({ ...base, photoCount: 0, condition: null, price: '0.5' });
    expect(Object.keys(e).sort()).toEqual(['condition', 'photos', 'price']);
  });
  it('lets services skip photos and condition', () => {
    expect(
      validateListing({
        ...base,
        kind: 'service',
        condition: null,
        photoCount: 0,
        exchangeType: 'free',
      }),
    ).toEqual({});
  });
  it('only offers service exchange for services', () => {
    expect(EXCHANGES_FOR.item).not.toContain('service_exchange');
    expect(
      validateListing({ ...base, exchangeType: 'service_exchange', tradePreference: 'design' })
        .exchangeType,
    ).toBeDefined();
  });
  it('needs what a trader wants', () => {
    expect(
      validateListing({ ...base, exchangeType: 'trade', tradePreference: ' ' }).tradePreference,
    ).toBeDefined();
  });
  it('checks auctions (whole dollars, 1 hour to 7 days)', () => {
    const auction = { ...base, exchangeType: 'auction' as const, openingBid: '10' };
    expect(validateListing(auction)).toEqual({});
    expect(validateListing({ ...auction, openingBid: '10.50' }).openingBid).toBeDefined();
    expect(validateListing({ ...auction, auctionHours: 200 }).auctionHours).toBeDefined();
  });
});

describe('listingColumns', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  it('only fills the fields the exchange type uses', () => {
    const c = listingColumns({ ...base, tradePreference: 'ignored', openingBid: '9' }, now);
    expect(c).toMatchObject({
      price_cents: 2500,
      trade_preference: null,
      opening_bid_cents: null,
      auction_ends_at: null,
    });
  });
  it('sets an auction end from now', () => {
    const c = listingColumns(
      { ...base, exchangeType: 'auction', openingBid: '10', auctionHours: 24 },
      now,
    );
    expect(c.auction_ends_at).toBe('2026-12-09T12:00:00.000Z');
    expect(c.price_cents).toBeNull();
    expect(c.opening_bid_cents).toBe(1000);
  });
  it('drops condition for services', () => {
    expect(
      listingColumns({ ...base, kind: 'service', exchangeType: 'free' }, now).condition,
    ).toBeNull();
  });
});

describe('offers, reports and appeals', () => {
  it('keeps trade offers to one short line', () => {
    expect(validateOfferText('ok')).not.toBeNull();
    expect(validateOfferText('A logo for your page')).toBeNull();
    expect(validateOfferText('x'.repeat(281))).not.toBeNull();
  });
  it('has the spec §40 report reasons', () => {
    expect(YARD_REPORT_REASONS.map((r) => r.value)).toEqual([
      'prohibited_item',
      'drugs',
      'weapons',
      'stolen_property',
      'fraud_scam',
      'counterfeit',
      'prohibited_exchange',
      'misleading',
      'harassment',
      'other',
    ]);
    expect(validateYardReport(null, '')).not.toBeNull();
    expect(validateYardReport('other', ' ')).not.toBeNull();
    expect(validateYardReport('drugs', '')).toBeNull();
  });
  it('asks for a real appeal', () => {
    expect(validateAppeal('pls')).not.toBeNull();
    expect(validateAppeal('It is a weed eater for lawns, a garden tool.')).toBeNull();
  });
});

describe('meetup check-in', () => {
  const at = '2026-12-08T15:00:00Z';
  it('opens 30 minutes before and closes 2 hours after', () => {
    expect(arrivalWindow(at, Date.parse('2026-12-08T14:20:00Z'))).toBe('early');
    expect(arrivalWindow(at, Date.parse('2026-12-08T14:31:00Z'))).toBe('open');
    expect(arrivalWindow(at, Date.parse('2026-12-08T16:59:00Z'))).toBe('open');
    expect(arrivalWindow(at, Date.parse('2026-12-08T17:01:00Z'))).toBe('over');
  });
  it('explains every server outcome', () => {
    expect(arrivalMessage({ outcome: 'arrived', distance_m: 12, radius_m: 50 }).tone).toBe(
      'success',
    );
    expect(arrivalMessage({ outcome: 'outside', distance_m: 240, radius_m: 50 }).message).toContain(
      '240 m',
    );
    const off = arrivalMessage({ outcome: 'off_campus', distance_m: 5200, radius_m: 2000 });
    expect(off.tone).toBe('error');
    expect(off.message).toContain('off campus');
    expect(off.message).toContain('5200 m');
    expect(off.message).toContain('2000 m');
    for (const outcome of [
      'low_accuracy',
      'mock_location',
      'rate_limited',
      'not_found',
      'no_campus',
    ]) {
      expect(arrivalMessage({ outcome, distance_m: null, radius_m: null }).tone).toBe('error');
    }
  });
});
