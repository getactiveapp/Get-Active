import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Chip } from '@/components/chip';
import { LocationPinPicker } from '@/components/maps';
import { Button, ChoiceList, CollapsibleSection, Input, Notice, Text } from '@/components/ui';
import { PhotoPermissionError, pickPhoto } from '@/features/profile';
import {
  BID_INCREMENTS,
  CONDITION_LABELS,
  photoHint,
  EXCHANGES_FOR,
  EXCHANGE_DESCRIPTIONS,
  EXCHANGE_LABELS,
  KIND_LABELS,
  YARD,
  createListing,
  formatMoney,
  getOwnListingRow,
  listingColumns,
  submitListing,
  syncListingPhotos,
  updateListing,
  validateListing,
  yardErrorMessage,
  type ListingDraft,
  type ListingErrors,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import type {
  YardCategory,
  YardItemCondition,
  YardListing,
  YardListingKind,
  YardMeetupSpot,
} from '@/types/database';

import { YardPhoto } from './yard-photo';

type Photo = { path: string } | { localUri: string };

const AUCTION_LENGTHS = [
  { hours: 1, label: '1 hour' },
  { hours: 24, label: '1 day' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '7 days' },
];

function draftFrom(listing: YardListing | null): ListingDraft {
  const hours = listing?.auction_ends_at
    ? Math.max(1, Math.round((new Date(listing.auction_ends_at).getTime() - Date.now()) / 3600_000))
    : 72;
  return {
    kind: listing?.kind ?? 'item',
    exchangeType: listing?.exchange_type ?? 'sell',
    categoryId: listing?.category_id ?? null,
    title: listing?.title ?? '',
    description: listing?.description ?? '',
    condition: listing?.condition ?? null,
    price: listing?.price_cents ? String(listing.price_cents / 100) : '',
    tradePreference: listing?.trade_preference ?? '',
    serviceTerms: listing?.service_terms ?? '',
    openingBid: listing?.opening_bid_cents ? String(listing.opening_bid_cents / 100) : '',
    bidIncrementCents: listing?.bid_increment_cents ?? 100,
    auctionHours: AUCTION_LENGTHS.find((a) => a.hours >= hours)?.hours ?? 168,
    meetupSpotId: listing?.meetup_spot_id ?? null,
    meetupPlace: listing?.meetup_place ?? '',
    meetupLatitude: listing?.meetup_latitude ?? null,
    meetupLongitude: listing?.meetup_longitude ?? null,
    photoCount: listing?.photo_paths.length ?? 0,
  };
}

/** Create or edit a listing (spec §37 flow): details, photos, then the automated checks. */
export function YardListingForm({
  listing,
  categories,
  spots,
  owner,
  campus = null,
}: {
  listing: YardListing | null;
  categories: readonly YardCategory[];
  spots: readonly YardMeetupSpot[];
  owner: { userId: string; universityId: string };
  campus?: { latitude: number; longitude: number; boundaryM?: number | null } | null;
}) {
  const { colors, radius, spacing } = useTheme();
  const [pinMode, setPinMode] = useState(
    Boolean(
      !listing?.meetup_spot_id &&
      listing?.meetup_latitude != null &&
      listing?.meetup_longitude != null,
    ),
  );
  const campusPoint = campus ? { latitude: campus.latitude, longitude: campus.longitude } : null;
  const boundaryM = campus?.boundaryM ?? null;
  const [draft, setDraft] = useState<ListingDraft>(() => draftFrom(listing));
  const hasAdvancedDefaults = Boolean(
    listing?.service_terms?.trim() ||
    listing?.meetup_spot_id ||
    listing?.meetup_latitude != null ||
    listing?.meetup_longitude != null ||
    listing?.meetup_place?.trim() ||
    (listing?.exchange_type === 'auction' &&
      ((listing.bid_increment_cents != null && listing.bid_increment_cents !== 100) ||
        draft.auctionHours !== 72)),
  );
  const [photos, setPhotos] = useState<Photo[]>(
    () => listing?.photo_paths.map((path) => ({ path })) ?? [],
  );
  const [saved, setSaved] = useState<YardListing | null>(listing);
  const [errors, setErrors] = useState<ListingErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'draft' | 'submit' | null>(null);
  const set = (patch: Partial<ListingDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const kindCategories = categories.filter((c) => c.kind === draft.kind);
  const live = listing && ['active', 'reserved'].includes(listing.status);

  function chooseKind(kind: YardListingKind) {
    set({
      kind,
      categoryId: null,
      condition: kind === 'service' ? null : draft.condition,
      exchangeType: EXCHANGES_FOR[kind].includes(draft.exchangeType) ? draft.exchangeType : 'sell',
    });
  }

  /** Take photo or choose from the library; both go through the same upload and checks. */
  async function addPhoto(source: 'library' | 'camera') {
    setError(null);
    try {
      const uri = await pickPhoto(source, [4, 3]);
      if (uri) setPhotos((p) => [...p, { localUri: uri }].slice(0, YARD.maxPhotos));
    } catch (e) {
      logger.warn('Adding a Yard photo failed', e);
      setError(
        e instanceof PhotoPermissionError
          ? e.message
          : source === 'camera'
            ? 'We couldn’t open the camera. You can choose a photo from your library instead.'
            : 'We couldn’t open your photos.',
      );
    }
  }

  async function save(submit: boolean) {
    const full = { ...draft, photoCount: photos.length };
    const invalid = validateListing(full);
    // Drafts may be saved without photos; submitting needs everything.
    if (!submit) delete invalid.photos;
    setErrors(invalid);
    if (Object.keys(invalid).length) {
      setError('Check the highlighted fields.');
      return;
    }
    setBusy(submit ? 'submit' : 'draft');
    setError(null);
    try {
      const columns = listingColumns(full);
      let row = saved;
      if (!row) {
        row = await createListing(columns, owner);
        setSaved(row);
      } else {
        // Auction end times always count from now ("from when you submit").
        row = await updateListing(row.id, columns);
        setSaved(row);
      }
      const paths = await syncListingPhotos(row, photos);
      setPhotos(paths.map((path) => ({ path })));
      // Photo changes can send a live listing back to draft; read the current status.
      row = (await getOwnListingRow(row.id)) ?? { ...row, photo_paths: paths };
      setSaved(row);
      if (!submit) {
        router.replace(`/yard/${row.id}`);
        return;
      }
      // An unchanged live listing stays live; there is nothing to resubmit.
      if (row.status === 'draft' || row.status === 'screening') await submitListing(row.id);
      router.replace(`/yard/${row.id}`);
    } catch (e) {
      logger.warn('Saving Yard listing failed', e);
      setError(yardErrorMessage(e));
      setBusy(null);
    }
  }

  const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.sm };
  return (
    <>
      {live ? (
        <Notice
          tone="brand"
          message="Editing a live listing takes it down until the changes pass the checks again."
        />
      ) : null}
      <View style={{ gap: spacing.xs }}>
        <Text variant="label">What are you listing?</Text>
        <View style={row}>
          {(['item', 'service'] as const).map((k) => (
            <Chip
              key={k}
              role="radio"
              label={`${KIND_LABELS[k]}`}
              selected={draft.kind === k}
              onPress={() => chooseKind(k)}
            />
          ))}
        </View>
      </View>
      <ChoiceList
        label="How do you want to exchange it?"
        choices={EXCHANGES_FOR[draft.kind].map((x) => ({
          value: x,
          label: EXCHANGE_LABELS[x],
          description: EXCHANGE_DESCRIPTIONS[x],
        }))}
        value={draft.exchangeType}
        onChange={(x) => set({ exchangeType: x })}
        error={errors.exchangeType}
      />
      <View style={{ gap: spacing.xs }}>
        <Text variant="label">Category</Text>
        <View style={row}>
          {kindCategories.map((c) => (
            <Chip
              key={c.id}
              role="radio"
              label={c.name}
              selected={draft.categoryId === c.id}
              onPress={() => set({ categoryId: c.id })}
            />
          ))}
        </View>
        {errors.category ? (
          <Text variant="caption" color="danger">
            {errors.category}
          </Text>
        ) : null}
      </View>
      <Input
        label="Title"
        value={draft.title}
        onChangeText={(title) => set({ title })}
        maxLength={YARD.titleMax}
        placeholder={draft.kind === 'item' ? 'Calculus textbook, 8th edition' : 'Fades and lineups'}
        error={errors.title}
      />
      <Input
        label="Description"
        value={draft.description}
        onChangeText={(description) => set({ description })}
        multiline
        maxLength={YARD.descriptionMax}
        style={{ minHeight: 120, textAlignVertical: 'top', paddingTop: spacing.sm }}
        hint={`${draft.description.trim().length}/${YARD.descriptionMax}`}
        error={errors.description}
      />
      {draft.kind === 'item' ? (
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Condition</Text>
          <View style={row}>
            {(Object.keys(CONDITION_LABELS) as YardItemCondition[]).map((c) => (
              <Chip
                key={c}
                role="radio"
                label={CONDITION_LABELS[c]}
                selected={draft.condition === c}
                onPress={() => set({ condition: c })}
              />
            ))}
          </View>
          {errors.condition ? (
            <Text variant="caption" color="danger">
              {errors.condition}
            </Text>
          ) : null}
        </View>
      ) : null}
      {draft.exchangeType === 'sell' ? (
        <Input
          label="Listed price (USD)"
          value={draft.price}
          onChangeText={(price) => set({ price })}
          keyboardType="decimal-pad"
          placeholder="25"
          hint="Paid in person. Get Active doesn’t take payments."
          error={errors.price}
        />
      ) : null}
      {draft.exchangeType === 'trade' || draft.exchangeType === 'service_exchange' ? (
        <Input
          label="What would you take in exchange?"
          value={draft.tradePreference}
          onChangeText={(tradePreference) => set({ tradePreference })}
          maxLength={YARD.tradeMax}
          placeholder={
            draft.exchangeType === 'service_exchange' ? 'Graphic design help' : 'A mini fridge'
          }
          error={errors.tradePreference}
        />
      ) : null}
      {draft.exchangeType === 'auction' ? (
        <Input
          label="Opening bid (whole dollars)"
          value={draft.openingBid}
          onChangeText={(openingBid) => set({ openingBid })}
          keyboardType="number-pad"
          placeholder="10"
          error={errors.openingBid}
        />
      ) : null}
      <View style={{ gap: spacing.xs }}>
        <Text variant="label">
          Photos ({photos.length}/{YARD.maxPhotos})
          {draft.kind === 'item' ? ' · at least 1' : ' · optional'}
        </Text>
        <Text variant="caption" color="textMuted">
          {photoHint(draft.kind)}
        </Text>
        <View style={row}>
          {photos.map((p, i) => (
            <View key={'path' in p ? p.path : p.localUri} style={{ width: '47%' }}>
              <YardPhoto
                path={'path' in p ? p.path : null}
                localUri={'localUri' in p ? p.localUri : null}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove photo ${i + 1}`}
                onPress={() => setPhotos((all) => all.filter((_, j) => j !== i))}
                hitSlop={8}
                style={{
                  position: 'absolute',
                  top: spacing.xs,
                  right: spacing.xs,
                  backgroundColor: colors.overlay,
                  borderRadius: radius.pill,
                  padding: spacing.xs,
                }}
              >
                <Ionicons name="close" size={18} color={colors.onPrimary} />
              </Pressable>
            </View>
          ))}
        </View>
        {photos.length < YARD.maxPhotos ? (
          <Button
            label="Add photo"
            variant="outline"
            size="md"
            fullWidth={false}
            leftIcon={<Ionicons name="camera-outline" size={18} color={colors.text} />}
            onPress={() =>
              Alert.alert('Add photo', 'Choose how you want to add a photo.', [
                { text: 'Take photo', onPress: () => void addPhoto('camera') },
                { text: 'Choose from library', onPress: () => void addPhoto('library') },
                { text: 'Cancel', style: 'cancel' },
              ])
            }
          />
        ) : null}
        {errors.photos ? (
          <Text variant="caption" color="danger">
            {errors.photos}
          </Text>
        ) : null}
      </View>
      <CollapsibleSection
        testID="yard-listing-advanced-options"
        forceExpanded={Boolean(errors.serviceTerms)}
        title="Advanced options"
        subtitle={
          draft.exchangeType === 'auction'
            ? 'Bid increment, auction length & meetup spot'
            : draft.kind === 'service'
              ? 'Service details & suggested meetup spot'
              : 'Suggested meetup spot'
        }
        defaultExpanded={hasAdvancedDefaults}
      >
        {draft.kind === 'service' ? (
          <Input
            label="Service details (optional)"
            value={draft.serviceTerms}
            onChangeText={(serviceTerms) => set({ serviceTerms })}
            maxLength={YARD.termsMax}
            placeholder="About 45 minutes. Bring your own clippers guard size."
            error={errors.serviceTerms}
          />
        ) : null}
        {draft.exchangeType === 'auction' ? (
          <>
            <View style={{ gap: spacing.xs }}>
              <Text variant="label">Bid increment</Text>
              <View style={row}>
                {BID_INCREMENTS.map((c) => (
                  <Chip
                    key={c}
                    role="radio"
                    label={formatMoney(c)}
                    selected={draft.bidIncrementCents === c}
                    onPress={() => set({ bidIncrementCents: c })}
                  />
                ))}
              </View>
            </View>
            <View style={{ gap: spacing.xs }}>
              <Text variant="label">Auction length (from when you submit)</Text>
              <View style={row}>
                {AUCTION_LENGTHS.map((a) => (
                  <Chip
                    key={a.hours}
                    role="radio"
                    label={a.label}
                    selected={draft.auctionHours === a.hours}
                    onPress={() => set({ auctionHours: a.hours })}
                  />
                ))}
              </View>
              <Text variant="caption" color="textMuted">
                A bid in the last {YARD.snipeWindowMinutes} minutes adds {YARD.snipeWindowMinutes}{' '}
                minutes (up to {YARD.snipeMaxExtensionMinutes} extra minutes), so nobody wins by
                sniping. The top bidder pays in person.
              </Text>
            </View>
          </>
        ) : null}
        <View style={{ gap: spacing.sm }}>
          <Text variant="label">Suggested meetup spot (optional)</Text>
          <View style={row}>
            <Chip
              role="radio"
              label="Decide later"
              selected={draft.meetupSpotId === null && !pinMode}
              onPress={() => {
                setPinMode(false);
                set({
                  meetupSpotId: null,
                  meetupPlace: '',
                  meetupLatitude: null,
                  meetupLongitude: null,
                });
              }}
            />
            <Chip
              role="radio"
              label="Drop a map pin"
              selected={pinMode}
              onPress={() => {
                setPinMode(true);
                set({ meetupSpotId: null });
              }}
            />
            {spots.map((s) => (
              <Chip
                key={s.id}
                role="radio"
                label={s.name}
                selected={draft.meetupSpotId === s.id}
                onPress={() => {
                  setPinMode(false);
                  set({
                    meetupSpotId: s.id,
                    meetupPlace: '',
                    meetupLatitude: null,
                    meetupLongitude: null,
                  });
                }}
              />
            ))}
          </View>
          {pinMode ? (
            <View style={{ gap: spacing.sm }}>
              <Input
                label="Meetup place name (optional)"
                value={draft.meetupPlace ?? ''}
                onChangeText={(v) => set({ meetupPlace: v })}
                placeholder="e.g., Student Center north steps"
                maxLength={120}
              />
              <LocationPinPicker
                testID="yard-listing-meetup-picker"
                value={
                  draft.meetupLatitude != null && draft.meetupLongitude != null
                    ? { latitude: draft.meetupLatitude, longitude: draft.meetupLongitude }
                    : null
                }
                campus={campusPoint}
                boundaryM={boundaryM}
                allowClear
                hint="Tap the map or drag the pin to show buyers where you prefer to meet on campus."
                onChange={(pt) =>
                  set({
                    meetupLatitude: pt?.latitude ?? null,
                    meetupLongitude: pt?.longitude ?? null,
                  })
                }
              />
            </View>
          ) : null}
        </View>
      </CollapsibleSection>
      <Text variant="caption" color="textMuted">
        Listings are checked automatically before they go live (text and photos). Nothing illegal
        may be sold, promoted, advertised or traded here: drugs, weapons, alcohol, fake IDs, stolen
        or counterfeit goods, gambling, sexual services or doing someone’s schoolwork, including
        coded wording or “trade for” offers. Unclear listings go to a University Admin.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      <Button
        label="Submit listing"
        loading={busy === 'submit'}
        disabled={busy !== null}
        onPress={() => void save(true)}
      />
      <Button
        label="Save draft"
        variant="outline"
        loading={busy === 'draft'}
        disabled={busy !== null}
        onPress={() => void save(false)}
      />
    </>
  );
}
