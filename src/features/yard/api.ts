import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { authErrorMessage } from '@/features/auth/errors';
import { signedUrl } from '@/lib/signed-url';
import { supabase } from '@/lib/supabase';
import type {
  Json,
  YardBidRow,
  YardBrowseRow,
  YardCategory,
  YardExchangeType,
  YardItemCondition,
  YardListing,
  YardListingKind,
  YardListingOfferRow,
  YardListingStatus,
  YardActivityRow,
  YardMeetupSpot,
  YardOfferKind,
  YardOfferStatus,
  YardQueueRow,
  YardReportReason,
  YardRestrictionRow,
} from '@/types/database';

import type { YardSort } from './form';

export const YARD_PHOTO_BUCKET = 'yard-photos';
export const YARD_SUBMIT_FUNCTION = 'yard-submit';
export const YARD_PHOTO_WIDTH = 1280;
export const YARD_PAGE_SIZE = 20;

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

/**
 * Yard RPCs raise messages written for members (paused access, limits, rules). Only fall back
 * to the generic text for raw row-level security or permission errors.
 */
export function yardErrorMessage(error: unknown): string {
  const e = error as { code?: string; message?: string } | null;
  if (
    e &&
    typeof e.message === 'string' &&
    typeof e.code === 'string' &&
    e.message &&
    !/row-level security|permission denied|violates|duplicate key|syntax/i.test(e.message)
  ) {
    return e.message;
  }
  return authErrorMessage(error);
}

// ---------- Reference data ----------

/** Shared categories plus the campus's own (RLS: yard.view). */
export async function listCategories(): Promise<YardCategory[]> {
  const { data, error } = await client()
    .from('yard_categories')
    .select('*')
    .eq('is_active', true)
    .order('kind')
    .order('sort_order');
  if (error) throw error;
  return data;
}

export async function listMeetupSpots(includeInactive = false): Promise<YardMeetupSpot[]> {
  let q = client().from('yard_meetup_spots').select('*');
  if (!includeInactive) q = q.eq('is_active', true);
  const { data, error } = await q.order('name');
  if (error) throw error;
  return data;
}

export interface NewMeetupSpot {
  universityId: string;
  name: string;
  details: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

/** University Admins only (RLS + the campus boundary guard). */
export async function createMeetupSpot(input: NewMeetupSpot): Promise<YardMeetupSpot> {
  const { data, error } = await client()
    .from('yard_meetup_spots')
    .insert({
      university_id: input.universityId,
      name: input.name.trim(),
      details: input.details.trim(),
      latitude: input.latitude,
      longitude: input.longitude,
      radius_m: input.radiusM,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function setMeetupSpotActive(id: string, isActive: boolean): Promise<void> {
  const { data, error } = await client()
    .from('yard_meetup_spots')
    .update({ is_active: isActive })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data.length) throw new Error('You can’t change this spot.');
}

export async function setCampusBoundary(meters: number): Promise<number> {
  const { data, error } = await client().rpc('yard_set_campus_boundary', { p_meters: meters });
  if (error) throw error;
  return data;
}

// ---------- Browse ----------

export interface BrowseFilter {
  query?: string;
  exchangeType?: YardExchangeType | null;
  kind?: YardListingKind | null;
  categoryId?: string | null;
  sort?: YardSort;
  offset?: number;
  limit?: number;
}

export async function browseListings(f: BrowseFilter): Promise<YardBrowseRow[]> {
  const { data, error } = await client().rpc('yard_browse', {
    p_query: f.query?.trim() || undefined,
    p_exchange_type: f.exchangeType ?? undefined,
    p_kind: f.kind ?? undefined,
    p_category_id: f.categoryId ?? undefined,
    p_sort: f.sort ?? 'newest',
    p_limit: f.limit ?? YARD_PAGE_SIZE,
    p_offset: f.offset ?? 0,
  });
  if (error) throw error;
  return data;
}

// ---------- One listing ----------

export interface SpotSummary {
  id: string;
  name: string;
  details: string;
  latitude: number;
  longitude: number;
  radius_m: number;
}

export interface ListingDetail {
  id: string;
  university_id: string;
  kind: YardListingKind;
  exchange_type: YardExchangeType;
  category_id: string;
  category_name: string;
  title: string;
  description: string;
  condition: YardItemCondition | null;
  price_cents: number | null;
  trade_preference: string | null;
  service_terms: string | null;
  opening_bid_cents: number | null;
  bid_increment_cents: number;
  auction_ends_at: string | null;
  original_ends_at: string | null;
  current_bid_cents: number | null;
  bid_count: number;
  photo_paths: string[];
  status: YardListingStatus;
  published_at: string | null;
  created_at: string;
  under_review: boolean;
  auction_reopen_count: number;
  meetup_spot: SpotSummary | null;
  meetup_place?: string | null;
  meetup_latitude?: number | null;
  meetup_longitude?: number | null;
  seller: {
    id: string;
    name: string;
    account_type: string;
    verified: boolean;
    graduation_year: number | null;
  };
  viewer: {
    is_seller: boolean;
    can_moderate: boolean;
    restricted: boolean;
    can_take_part: boolean;
    is_leading_bidder: boolean;
    /** Backed out of this auction as the winner: can't bid on it again. */
    barred: boolean;
    my_offer: {
      id: string;
      kind: YardOfferKind;
      status: YardOfferStatus;
      meetup_at: string | null;
      offer_text: string | null;
    } | null;
  };
  screening: { rule?: { risk?: string; labels?: string[] }; ai?: Record<string, Json> } | null;
  rejection_reason: string | null;
  appealed: boolean;
  moderation_note: string | null;
  pending_offers: number | null;
}

/** Null when the listing doesn't exist or isn't visible to you (the database decides). */
export async function getListing(id: string): Promise<ListingDetail | null> {
  const { data, error } = await client().rpc('yard_listing', { p_listing_id: id });
  if (error) {
    if (error.code === 'P0002') return null;
    throw error;
  }
  return data as unknown as ListingDetail;
}

/** The seller's own row (for editing). */
export async function getOwnListingRow(id: string): Promise<YardListing | null> {
  const { data, error } = await client()
    .from('yard_listings')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function listingBids(id: string): Promise<YardBidRow[]> {
  const { data, error } = await client().rpc('yard_listing_bids', { p_listing_id: id });
  if (error) throw error;
  return data;
}

export async function listingOffers(id: string): Promise<YardListingOfferRow[]> {
  const { data, error } = await client().rpc('yard_listing_offers', { p_listing_id: id });
  if (error) throw error;
  return data;
}

// ---------- Seller: drafts, photos, submit ----------

export type ListingColumns = ReturnType<typeof import('./form').listingColumns>;

export async function createListing(
  columns: ListingColumns,
  owner: { userId: string; universityId: string },
): Promise<YardListing> {
  const { data, error } = await client()
    .from('yard_listings')
    .insert({ ...columns, seller_id: owner.userId, university_id: owner.universityId })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updateListing(
  id: string,
  columns: Partial<ListingColumns>,
): Promise<YardListing> {
  const { data, error } = await client()
    .from('yard_listings')
    .update(columns)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export function yardPhotoPath(
  listing: Pick<YardListing, 'id' | 'university_id'>,
  now = Date.now(),
  n = 0,
): string {
  return `${listing.university_id}/${listing.id}/${now}-${n}.jpg`;
}

/**
 * Makes the listing's photos match `wanted`: local URIs are resized and uploaded, kept paths
 * stay, and photos that were removed are deleted from Storage after the row stops using them.
 */
export async function syncListingPhotos(
  listing: Pick<YardListing, 'id' | 'university_id' | 'photo_paths'>,
  wanted: readonly ({ path: string } | { localUri: string })[],
): Promise<string[]> {
  const c = client();
  const uploaded: string[] = [];
  const next: string[] = [];
  const now = Date.now();
  try {
    for (const [i, photo] of wanted.entries()) {
      if ('path' in photo) {
        next.push(photo.path);
        continue;
      }
      const rendered = await ImageManipulator.manipulate(photo.localUri)
        .resize({ width: YARD_PHOTO_WIDTH })
        .renderAsync();
      const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
      const body = await (await fetch(saved.uri)).arrayBuffer();
      const path = yardPhotoPath(listing, now, i);
      const { error } = await c.storage
        .from(YARD_PHOTO_BUCKET)
        .upload(path, body, { contentType: 'image/jpeg', upsert: false });
      if (error) throw error;
      uploaded.push(path);
      next.push(path);
    }
    const same =
      next.length === listing.photo_paths.length &&
      next.every((p, i) => listing.photo_paths[i] === p);
    if (!same) await updateListing(listing.id, { photo_paths: next } as Partial<ListingColumns>);
  } catch (e) {
    if (uploaded.length) await c.storage.from(YARD_PHOTO_BUCKET).remove(uploaded);
    throw e;
  }
  const dropped = listing.photo_paths.filter((p) => !next.includes(p));
  if (dropped.length) {
    const { error } = await c.storage.from(YARD_PHOTO_BUCKET).remove(dropped);
    if (error) throw error;
  }
  return next;
}

export interface SubmitResult {
  status: YardListingStatus;
  message: string | null;
}

/** Runs the automated checks (Edge Function) and publishes, holds or rejects the listing. */
export async function submitListing(id: string): Promise<SubmitResult> {
  const { data, error } = await client().functions.invoke(YARD_SUBMIT_FUNCTION, {
    body: { listing_id: id },
  });
  if (error) {
    const context = (error as { context?: unknown }).context;
    if (context && typeof (context as Response).json === 'function') {
      let body: { error?: string } = {};
      try {
        body = (await (context as Response).json()) as { error?: string };
      } catch {
        // fall through to the generic message
      }
      if (body.error) throw new Error(body.error);
    }
    throw error;
  }
  return data as SubmitResult;
}

export async function appealListing(id: string, note: string): Promise<YardListingStatus> {
  const { data, error } = await client().rpc('yard_appeal_listing', {
    p_listing_id: id,
    p_note: note.trim(),
  });
  if (error) throw error;
  return data;
}

export async function withdrawListing(id: string): Promise<YardListingStatus> {
  const { data, error } = await client().rpc('yard_withdraw_listing', { p_listing_id: id });
  if (error) throw error;
  return data;
}

/** Photos first (Storage needs the row to authorize), then the row. */
export async function deleteListing(listing: { id: string; photo_paths: string[] }): Promise<void> {
  const c = client();
  if (listing.photo_paths.length) {
    const { error } = await c.storage.from(YARD_PHOTO_BUCKET).remove(listing.photo_paths);
    if (error) throw error;
  }
  const { data, error } = await c.from('yard_listings').delete().eq('id', listing.id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Withdraw the listing first, then delete it.');
}

export async function myListings(): Promise<YardListing[]> {
  const { data: auth } = await client().auth.getUser();
  if (!auth.user) return [];
  const { data, error } = await client()
    .from('yard_listings')
    .select('*')
    .eq('seller_id', auth.user.id)
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function myActivity(): Promise<YardActivityRow[]> {
  const { data, error } = await client().rpc('yard_my_activity');
  if (error) throw error;
  return data;
}

/**
 * Account deletion: remove the photos of the signed-in member's listings from Storage first
 * (Storage authorizes through the listing rows, which go with the account).
 */
export async function removeMyYardPhotos(): Promise<void> {
  const c = client();
  const { data: auth } = await c.auth.getUser();
  if (!auth.user) return;
  const { data, error } = await c
    .from('yard_listings')
    .select('photo_paths')
    .eq('seller_id', auth.user.id);
  if (error) throw error;
  const paths = (data ?? []).flatMap((r) => r.photo_paths);
  for (let i = 0; i < paths.length; i += 100) {
    const { error: removeError } = await c.storage
      .from(YARD_PHOTO_BUCKET)
      .remove(paths.slice(i, i + 100));
    if (removeError) throw removeError;
  }
}

// ---------- Buyers: offers, claims, bids ----------

export async function makeOffer(listingId: string, offerText?: string): Promise<string> {
  const { data, error } = await client().rpc('yard_make_offer', {
    p_listing_id: listingId,
    p_offer_text: offerText?.trim() || undefined,
  });
  if (error) throw error;
  return data;
}

export async function placeBid(
  listingId: string,
  amountCents: number,
): Promise<{ amount_cents: number; auction_ends_at: string; extended: boolean }> {
  const { data, error } = await client().rpc('yard_place_bid', {
    p_listing_id: listingId,
    p_amount_cents: amountCents,
  });
  if (error) throw error;
  return data as unknown as { amount_cents: number; auction_ends_at: string; extended: boolean };
}

export async function respondToOffer(
  offerId: string,
  accept: boolean,
  meetup?: {
    spotId: string | null;
    at: Date;
    pin?: { latitude: number; longitude: number; place: string; radiusM: number } | null;
  },
): Promise<YardOfferStatus> {
  const { data, error } = await client().rpc('yard_respond_offer', {
    p_offer_id: offerId,
    p_accept: accept,
    p_meetup_spot_id: meetup?.spotId ?? undefined,
    p_meetup_at: meetup ? meetup.at.toISOString() : undefined,
    p_meetup_latitude: meetup?.pin?.latitude,
    p_meetup_longitude: meetup?.pin?.longitude,
    p_meetup_place: meetup?.pin?.place,
    p_meetup_radius_m: meetup?.pin?.radiusM,
  });
  if (error) throw error;
  return data;
}

export async function cancelOffer(offerId: string): Promise<YardOfferStatus> {
  const { data, error } = await client().rpc('yard_cancel_offer', { p_offer_id: offerId });
  if (error) throw error;
  return data;
}

export async function completeOffer(offerId: string): Promise<YardOfferStatus> {
  const { data, error } = await client().rpc('yard_complete_offer', { p_offer_id: offerId });
  if (error) throw error;
  return data;
}

export interface OfferDetail {
  id: string;
  kind: YardOfferKind;
  status: YardOfferStatus;
  offer_text: string | null;
  amount_cents: number | null;
  meetup_at: string | null;
  created_at: string;
  seller_arrived_at: string | null;
  buyer_arrived_at: string | null;
  is_seller: boolean;
  /** Who is looking: the seller, the buyer, or an Owner who isn't part of the exchange. */
  viewer_role?: 'seller' | 'buyer' | 'owner';
  listing: {
    id: string;
    title: string;
    status: YardListingStatus;
    exchange_type: YardExchangeType;
    kind: YardListingKind;
    price_cents: number | null;
    photo_path: string | null;
    removed: boolean;
  };
  other: { name: string; account_type: string };
  meetup_spot: SpotSummary | null;
}

export async function getOffer(id: string): Promise<OfferDetail | null> {
  const { data, error } = await client().rpc('yard_offer', { p_offer_id: id });
  if (error) {
    if (error.code === 'P0002') return null;
    throw error;
  }
  return data as unknown as OfferDetail;
}

export interface ArrivalResult {
  outcome: string;
  distance_m: number | null;
  radius_m: number | null;
}

/** Check-in at the meetup place. The database requires the member to be on campus and at the pin. Only the arrival time is stored. */
export async function arriveAtSpot(
  offerId: string,
  fix: { latitude: number; longitude: number; accuracy: number | null; mocked: boolean },
): Promise<ArrivalResult> {
  const { data, error } = await client().rpc('yard_arrive', {
    p_offer_id: offerId,
    p_latitude: fix.latitude,
    p_longitude: fix.longitude,
    p_accuracy_m: fix.accuracy ?? 9999,
    p_mocked: fix.mocked,
  });
  if (error) throw error;
  const row = data[0];
  if (!row) throw new Error('No answer from the check-in.');
  return row;
}

// ---------- Reports and moderation ----------

export async function reportListing(
  listingId: string,
  reason: YardReportReason,
  details: string,
): Promise<string> {
  const { data, error } = await client().rpc('yard_report_listing', {
    p_listing_id: listingId,
    p_reason: reason,
    p_details: details.trim(),
  });
  if (error) throw error;
  return data;
}

export async function reviewQueue(): Promise<YardQueueRow[]> {
  const { data, error } = await client().rpc('yard_review_queue');
  if (error) throw error;
  return data;
}

export type ModerationAction = 'approve' | 'dismiss' | 'remove';

/** Removal returns the listing's photo paths; moderators delete them from Storage. */
export async function moderateListing(
  listingId: string,
  action: ModerationAction,
  note: string,
): Promise<void> {
  const c = client();
  const { data, error } = await c.rpc('yard_moderate_listing', {
    p_listing_id: listingId,
    p_action: action,
    p_note: note.trim() || undefined,
  });
  if (error) throw error;
  const paths = data ?? [];
  if (paths.length) {
    const { error: removeError } = await c.storage.from(YARD_PHOTO_BUCKET).remove(paths);
    if (removeError) throw removeError;
  }
}

/** `days` null = permanent. */
export async function restrictMember(
  userId: string,
  days: number | null,
  reason: string,
): Promise<string> {
  const { data, error } = await client().rpc('yard_restrict_member', {
    p_user_id: userId,
    // The SQL parameter accepts null (permanent); the generated type doesn't say so.
    p_days: days as number,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data;
}

export async function liftRestriction(id: string, note?: string): Promise<void> {
  const { error } = await client().rpc('yard_lift_restriction', {
    p_restriction_id: id,
    p_note: note?.trim() || undefined,
  });
  if (error) throw error;
}

export async function activeRestrictions(): Promise<YardRestrictionRow[]> {
  const { data, error } = await client().rpc('yard_active_restrictions');
  if (error) throw error;
  return data;
}

export function yardPhotoUrl(path: string): Promise<string> {
  return signedUrl(YARD_PHOTO_BUCKET, path);
}
