import type {
  YardExchangeType,
  YardItemCondition,
  YardListingKind,
  YardListingStatus,
  YardOfferKind,
  YardOfferStatus,
  YardReportReason,
} from '@/types/database';

/** Mirrors private.yard_limits() and the yard_listings checks (the database enforces them). */
export const YARD = {
  titleMin: 3,
  titleMax: 80,
  descriptionMin: 10,
  descriptionMax: 1500,
  tradeMin: 3,
  tradeMax: 200,
  termsMax: 300,
  offerTextMin: 3,
  offerTextMax: 280,
  reportDetailsMax: 500,
  appealMin: 10,
  appealMax: 500,
  maxPhotos: 4,
  minPriceCents: 100,
  maxPriceCents: 1_000_000,
  auctionMinHours: 1,
  auctionMaxDays: 7,
  snipeWindowMinutes: 2,
  snipeMaxExtensionMinutes: 60,
  meetupMinMinutes: 10,
  meetupMaxDays: 14,
} as const;

export const BID_INCREMENTS = [100, 500, 1000, 2500] as const;

/**
 * Photo hint under the Photos label on the listing form (Jalen, Dec 9): encourage sellers to use
 * their own real photos so buyers can trust the listing. Items need at least one photo; services
 * are optional. No "verified photo" claim: photos are checked for prohibited content, not
 * authenticity.
 */
export function photoHint(kind: YardListingKind): string {
  return kind === 'item'
    ? 'Use your own photos of the actual item.'
    : 'Optional. Add your own real photos of your work. Buyers trust real photos.';
}

export const KIND_LABELS: Record<YardListingKind, string> = { item: 'Item', service: 'Service' };

export const EXCHANGE_LABELS: Record<YardExchangeType, string> = {
  sell: 'For sale',
  trade: 'Trade',
  service_exchange: 'Service exchange',
  free: 'Free',
  auction: 'Auction',
};

export const EXCHANGE_DESCRIPTIONS: Record<YardExchangeType, string> = {
  sell: 'Set a listed price. Pay in person when you meet. Get Active doesn’t take payments.',
  trade: 'Say what you’d take in exchange. People send one-line trade offers.',
  service_exchange: 'Swap your service for someone else’s (e.g. a haircut for graphic design).',
  free: 'Give it away. People ask for it and you choose who gets it.',
  auction: 'People bid in whole dollars until the end time. The top bidder pays in person.',
};

/** Exchange types offered per listing kind (spec §35). */
export const EXCHANGES_FOR: Record<YardListingKind, readonly YardExchangeType[]> = {
  item: ['sell', 'trade', 'free', 'auction'],
  service: ['sell', 'service_exchange', 'trade', 'free'],
};

export const CONDITION_LABELS: Record<YardItemCondition, string> = {
  new: 'New',
  like_new: 'Like new',
  good: 'Good',
  fair: 'Fair',
  for_parts: 'For parts',
};

export const STATUS_LABELS: Record<YardListingStatus, string> = {
  draft: 'Draft',
  screening: 'Checking',
  pending_review: 'In review',
  active: 'Live',
  reserved: 'Reserved',
  completed: 'Completed',
  ended: 'Ended',
  withdrawn: 'Withdrawn',
  rejected: 'Not published',
  removed: 'Removed',
};

export const OFFER_KIND_LABELS: Record<YardOfferKind, string> = {
  request: 'Request to buy',
  trade: 'Trade offer',
  claim: 'Giveaway request',
  auction_win: 'Auction win',
};

export const OFFER_STATUS_LABELS: Record<YardOfferStatus, string> = {
  pending: 'Waiting for the seller',
  accepted: 'Accepted · meetup planned',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  cancelled: 'Cancelled',
  completed: 'Completed',
};

/** Spec §40. */
export const YARD_REPORT_REASONS: readonly {
  value: YardReportReason;
  label: string;
  description?: string;
}[] = [
  { value: 'prohibited_item', label: 'Prohibited item' },
  { value: 'drugs', label: 'Drugs or drug-related activity' },
  { value: 'weapons', label: 'Weapons' },
  { value: 'stolen_property', label: 'Stolen property' },
  { value: 'fraud_scam', label: 'Fraud or scam' },
  { value: 'counterfeit', label: 'Counterfeit item' },
  { value: 'prohibited_exchange', label: 'Prohibited trade or exchange' },
  { value: 'misleading', label: 'Misleading listing' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'other', label: 'Other', description: 'Tell us what’s wrong' },
];

export const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'ending_soon', label: 'Ending soon' },
  { value: 'price_low', label: 'Price: low to high' },
  { value: 'price_high', label: 'Price: high to low' },
] as const;
export type YardSort = (typeof SORTS)[number]['value'];

/** "$25" or "$12.50". */
export function formatMoney(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toFixed(2)}`;
}

/** Parses "$25", "25", "25.50" into cents; null when it isn't a valid amount. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** One-line price summary for a card. */
export function priceLine(l: {
  exchange_type: YardExchangeType;
  price_cents: number | null;
  current_bid_cents?: number | null;
  opening_bid_cents?: number | null;
  trade_preference?: string | null;
}): string {
  switch (l.exchange_type) {
    case 'sell':
      return l.price_cents ? formatMoney(l.price_cents) : 'For sale';
    case 'free':
      return 'Free';
    case 'auction':
      if (l.current_bid_cents) return `${formatMoney(l.current_bid_cents)} bid`;
      return l.opening_bid_cents ? `Opens at ${formatMoney(l.opening_bid_cents)}` : 'Auction';
    case 'trade':
    case 'service_exchange':
      return l.trade_preference ? `Trade for ${l.trade_preference}` : 'Trade';
  }
}

/** Smallest bid the server will take (opening bid, then current + increment). */
export function minimumBid(l: {
  current_bid_cents: number | null;
  opening_bid_cents: number | null;
  bid_increment_cents: number;
}): number {
  if (l.current_bid_cents) return l.current_bid_cents + l.bid_increment_cents;
  return l.opening_bid_cents ?? YARD.minPriceCents;
}

/** "2d 4h left", "35m left", "Ended". */
export function timeLeft(endsAt: string, now: number = Date.now()): string {
  const ms = new Date(endsAt).getTime() - now;
  if (ms <= 0) return 'Ended';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'Under a minute left';
  if (minutes < 60) return `${minutes}m left`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m left`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h left`;
}

export interface ListingDraft {
  kind: YardListingKind;
  exchangeType: YardExchangeType;
  categoryId: string | null;
  title: string;
  description: string;
  condition: YardItemCondition | null;
  price: string;
  tradePreference: string;
  serviceTerms: string;
  openingBid: string;
  bidIncrementCents: number;
  auctionHours: number;
  meetupSpotId: string | null;
  meetupPlace?: string;
  meetupLatitude?: number | null;
  meetupLongitude?: number | null;
  photoCount: number;
}

export type ListingErrors = Partial<
  Record<
    | 'category'
    | 'title'
    | 'description'
    | 'condition'
    | 'price'
    | 'tradePreference'
    | 'serviceTerms'
    | 'openingBid'
    | 'auctionHours'
    | 'photos'
    | 'exchangeType',
    string
  >
>;

/** Mirrors the database checks so people see problems before saving. */
export function validateListing(d: ListingDraft): ListingErrors {
  const e: ListingErrors = {};
  if (!EXCHANGES_FOR[d.kind].includes(d.exchangeType)) {
    e.exchangeType = `${KIND_LABELS[d.kind]}s can’t be listed as ${EXCHANGE_LABELS[d.exchangeType].toLowerCase()}.`;
  }
  if (!d.categoryId) e.category = 'Choose a category.';
  const title = d.title.trim();
  if (title.length < YARD.titleMin) e.title = 'Give it a short title.';
  else if (title.length > YARD.titleMax)
    e.title = `Keep the title under ${YARD.titleMax} characters.`;
  const description = d.description.trim();
  if (description.length < YARD.descriptionMin) {
    e.description = 'Describe it in a sentence or two.';
  } else if (description.length > YARD.descriptionMax) {
    e.description = `Keep it under ${YARD.descriptionMax} characters.`;
  }
  if (d.kind === 'item' && !d.condition) e.condition = 'Choose the condition.';
  if (d.kind === 'item' && d.photoCount < 1) e.photos = 'Add at least one photo of the item.';
  if (d.photoCount > YARD.maxPhotos) e.photos = `Up to ${YARD.maxPhotos} photos.`;
  if (d.serviceTerms.trim().length > YARD.termsMax) {
    e.serviceTerms = `Keep it under ${YARD.termsMax} characters.`;
  }
  if (d.exchangeType === 'sell') {
    const cents = parseMoney(d.price);
    if (cents === null || cents < YARD.minPriceCents) e.price = 'Enter a price of at least $1.';
    else if (cents > YARD.maxPriceCents) e.price = 'Prices can be up to $10,000.';
  }
  if (d.exchangeType === 'trade' || d.exchangeType === 'service_exchange') {
    const t = d.tradePreference.trim();
    if (t.length < YARD.tradeMin) e.tradePreference = 'Say what you’d take in exchange.';
    else if (t.length > YARD.tradeMax)
      e.tradePreference = `Keep it under ${YARD.tradeMax} characters.`;
  }
  if (d.exchangeType === 'auction') {
    const cents = parseMoney(d.openingBid);
    if (cents === null || cents < YARD.minPriceCents || cents % 100 !== 0) {
      e.openingBid = 'Opening bids are whole dollars, at least $1.';
    } else if (cents > YARD.maxPriceCents) e.openingBid = 'Bids can be up to $10,000.';
    if (d.auctionHours < YARD.auctionMinHours || d.auctionHours > YARD.auctionMaxDays * 24) {
      e.auctionHours = 'Auctions run from 1 hour to 7 days.';
    }
  }
  return e;
}

/** The yard_listings columns for a draft (insert or update). */
export function listingColumns(d: ListingDraft, now: number = Date.now()) {
  const trade =
    d.exchangeType === 'trade' || d.exchangeType === 'service_exchange'
      ? d.tradePreference.trim()
      : null;
  return {
    kind: d.kind,
    exchange_type: d.exchangeType,
    category_id: d.categoryId ?? '',
    title: d.title.trim(),
    description: d.description.trim(),
    condition: d.kind === 'item' ? d.condition : null,
    price_cents: d.exchangeType === 'sell' ? parseMoney(d.price) : null,
    trade_preference: trade,
    service_terms: d.kind === 'service' && d.serviceTerms.trim() ? d.serviceTerms.trim() : null,
    opening_bid_cents: d.exchangeType === 'auction' ? parseMoney(d.openingBid) : null,
    bid_increment_cents: d.exchangeType === 'auction' ? d.bidIncrementCents : 100,
    auction_ends_at:
      d.exchangeType === 'auction' ? new Date(now + d.auctionHours * 3600_000).toISOString() : null,
    meetup_spot_id: d.meetupSpotId,
    meetup_place: d.meetupSpotId ? null : d.meetupPlace?.trim() || null,
    meetup_latitude: d.meetupSpotId ? null : (d.meetupLatitude ?? null),
    meetup_longitude: d.meetupSpotId ? null : (d.meetupLongitude ?? null),
  };
}

export function validateOfferText(text: string): string | null {
  const t = text.trim();
  if (t.length < YARD.offerTextMin) return 'Say what you’d trade (one short line).';
  if (t.length > YARD.offerTextMax) return `Keep it under ${YARD.offerTextMax} characters.`;
  return null;
}

export function validateYardReport(
  reason: YardReportReason | null,
  details: string,
): string | null {
  if (!reason) return 'Choose a reason.';
  if (reason === 'other' && !details.trim()) return 'Tell us what’s wrong.';
  if (details.trim().length > YARD.reportDetailsMax) {
    return `Keep details under ${YARD.reportDetailsMax} characters.`;
  }
  return null;
}

export function validateAppeal(note: string): string | null {
  const t = note.trim();
  if (t.length < YARD.appealMin) return 'Explain in a sentence why the listing is allowed.';
  if (t.length > YARD.appealMax) return `Keep it under ${YARD.appealMax} characters.`;
  return null;
}

/** Meetup time choices: the next whole half hours from 30 min out, within 14 days. */
export function meetupSlots(now: number = Date.now(), count = 12): Date[] {
  const half = 30 * 60_000;
  const first = Math.ceil((now + YARD.meetupMinMinutes * 60_000) / half) * half;
  const out: Date[] = [];
  for (let t = first; out.length < count; t += half) out.push(new Date(t));
  return out;
}

/** Window for "I'm at the spot": 30 minutes before to 2 hours after the meetup. */
export function arrivalWindow(meetupAt: string, now: number = Date.now()) {
  const at = new Date(meetupAt).getTime();
  if (now < at - 30 * 60_000) return 'early' as const;
  if (now > at + 120 * 60_000) return 'over' as const;
  return 'open' as const;
}

/** Messages for public.yard_arrive outcomes. */
export function arrivalMessage(r: {
  outcome: string;
  distance_m: number | null;
  radius_m: number | null;
}): {
  tone: 'success' | 'error' | 'info';
  message: string;
} {
  const away = r.distance_m !== null ? `${Math.round(r.distance_m)} m` : null;
  switch (r.outcome) {
    case 'arrived':
      return {
        tone: 'success',
        message: 'You’re at the meetup place on campus. The other person can see you’ve arrived.',
      };
    case 'already_arrived':
      return { tone: 'info', message: 'You already checked in at the meetup place.' };
    case 'outside':
      return {
        tone: 'error',
        message: `You’re ${away ?? 'too far'} from the meetup pin. Get within ${r.radius_m ?? 75} m and try again.`,
      };
    case 'off_campus':
      return {
        tone: 'error',
        message: `You’re off campus${away ? ` (${away} from the campus centre; the boundary is ${r.radius_m ?? '—'} m)` : ''}. Meetups and check-ins only happen on campus. Head to campus to meet.`,
      };
    case 'no_campus':
      return {
        tone: 'error',
        message: 'Your campus location isn’t set, so check-ins can’t be verified yet.',
      };
    case 'low_accuracy':
      return {
        tone: 'error',
        message:
          'Your GPS signal isn’t precise enough yet. Step outside or wait a few seconds and try again.',
      };
    case 'mock_location':
      return { tone: 'error', message: 'Turn off mock location apps to check in.' };
    case 'not_open':
      return { tone: 'info', message: 'Check in from 30 minutes before the meetup.' };
    case 'ended':
      return { tone: 'info', message: 'This meetup time has passed.' };
    case 'no_spot':
      return { tone: 'info', message: 'This meetup has no pin to check in at.' };
    case 'rate_limited':
      return { tone: 'error', message: 'Too many tries. Wait a minute and try again.' };
    default:
      return { tone: 'error', message: 'This meetup isn’t open for check-in.' };
  }
}
