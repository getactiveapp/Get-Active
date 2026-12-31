import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useNavigation, usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Chip } from '@/components/chip';
import { LocationPinPicker } from '@/components/maps';
import { DateTimeField } from '@/components/date-time-field';
import { TagPicker } from '@/components/tag-picker';
import { Toggle } from '@/components/toggle';
import { EventImage } from '@/components/event-image';
import { SongCard } from '@/components/song-card';
import { SongSearchScreen } from '@/components/song-search-screen';
import { Button, Input, Notice, Text } from '@/components/ui';
import {
  EVENT_CATEGORIES,
  categoryAccent,
  EVENT_LIMITS,
  audienceText,
  categoryLabel,
  formatEventDay,
  formatEventTime,
  listHostedEvents,
  suggestedSongs,
  type EventSong,
  useCampus,
  validateEventForm,
  type EventFields,
  type EventFormErrors,
  type EventFormValues,
} from '@/features/events';
import { PhotoPermissionError, pickPhoto } from '@/features/profile';
import { logger } from '@/lib/logger';
import { useResponsive, useTheme } from '@/theme';
import type { Event, EventHostKind, Interest } from '@/types/database';

export interface EventFormSubmit {
  fields: EventFields;
  publish: boolean;
  /** New local image to upload, if one was picked. */
  imageUri: string | null;
  /** The existing image should be removed. */
  removeImage: boolean;
}

export interface EventHostChoice {
  /** null = host as yourself. */
  id: string | null;
  label: string;
}

export interface EventFormHost {
  choices: EventHostChoice[];
  selectedId: string | null;
  onChange: (id: string | null) => void;
  /** Explains what the current choice means (organizer label, can't change later). */
  helper?: string | null;
}

export interface EventFormProps {
  initial: EventFormValues;
  existing?: Event;
  interests: Interest[];
  timeZone: string;
  /** Who will be able to see the event (alumni rule). */
  hostKind: EventHostKind;
  saving: boolean;
  error: string | null;
  onSubmit: (submit: EventFormSubmit) => void;
  /** "Hosted by" choices (new events only; the host can't change later). */
  host?: EventFormHost | null;
  /** Content shown above step 1 (e.g. the short explanation of what hosting does). */
  intro?: ReactNode;
  /** Shown when the host's organizations couldn't be loaded (hosting as yourself still works). */
  hostError?: string | null;
}

type IconName = ComponentProps<typeof Ionicons>['name'];
type Step = 'cover' | 'details';
type Sheet =
  'when' | 'location' | 'category' | 'host' | 'map' | 'tags' | 'attendance' | 'sharing' | 'tickets';

/** A place this host used before, offered as a quick-pick chip under Location. */
export interface RecentLocation {
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
}

/** Pure helper (tested): distinct recent places from the host's own events, newest first. */
export function recentLocationsFrom(
  events: Pick<
    Event,
    'location_name' | 'location_address' | 'location_latitude' | 'location_longitude'
  >[],
  max = 5,
): RecentLocation[] {
  const seen = new Set<string>();
  const out: RecentLocation[] = [];
  for (const e of events) {
    const name = (e.location_name ?? '').trim();
    if (!name) continue;
    const address = (e.location_address ?? '').trim();
    const key = name.toLowerCase() + '|' + address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      address,
      latitude: e.location_latitude ?? null,
      longitude: e.location_longitude ?? null,
    });
    if (out.length >= max) break;
  }
  return out;
}

function nextHour(): Date {
  const d = new Date(Date.now() + 86400000);
  d.setMinutes(0, 0, 0);
  return d;
}

/**
 * Host / edit an event, laid out like Instagram's New post flow:
 * step 1 picks the cover photo, step 2 holds the title, description and one row per detail,
 * each row opening a focused sheet. Every field, check and save action from the single-page
 * form is kept.
 */
export function EventForm({
  initial,
  existing,
  interests,
  timeZone,
  hostKind,
  saving,
  error,
  onSubmit,
  host,
  intro,
  hostError,
}: EventFormProps) {
  const { spacing, colors } = useTheme();
  const { horizontalPadding, isWide, contentWidth } = useResponsive();
  const navigation = useNavigation();
  const campus = useCampus();
  const campusPoint =
    campus.university?.latitude != null && campus.university?.longitude != null
      ? {
          latitude: Number(campus.university.latitude),
          longitude: Number(campus.university.longitude),
        }
      : null;
  const [step, setStep] = useState<Step>('cover');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [values, setValues] = useState<EventFormValues>(initial);
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentLocation[]>([]);
  const [songSearchOpen, setSongSearchOpen] = useState(false);
  const [suggested, setSuggested] = useState<EventSong[]>([]);
  // Set right before a successful submit hands off, so leaving after Post isn't caught as "back".

  const userId = campus.profile?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    listHostedEvents(userId)
      .then((events) => {
        if (!cancelled) setRecent(recentLocationsFrom(events.filter((e) => e.id !== existing?.id)));
      })
      .catch((e: unknown) => logger.warn('Loading recent event locations failed', e));
    return () => {
      cancelled = true;
    };
  }, [userId, existing?.id]);

  const goToDetails = useCallback(() => setStep('details'), []);
  const goToCover = useCallback(() => {
    setSheet(null);
    setStep('cover');
  }, []);

  // Back from step 2 returns to the cover step and keeps everything typed so far.
  usePreventRemove(step === 'details' && !saving, () => {
    if (songSearchOpen) setSongSearchOpen(false);
    else if (sheet) setSheet(null);
    else goToCover();
  });
  useEffect(() => {
    if (step !== 'details') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (songSearchOpen) {
        setSongSearchOpen(false);
        return true;
      }
      if (sheet) {
        setSheet(null);
        return true;
      }
      goToCover();
      return true;
    });
    return () => back.remove();
  }, [step, sheet, songSearchOpen, goToCover]);

  useEffect(() => {
    navigation.setOptions({
      title: existing ? 'Edit event' : step === 'cover' ? 'New event' : 'Event details',
      headerLeft: () => (
        <HeaderBack
          onPress={() => {
            if (step === 'details') goToCover();
            else if (router.canGoBack()) router.back();
            else router.replace('/');
          }}
        />
      ),
      headerRight: step === 'cover' ? () => <HeaderNext onPress={goToDetails} /> : undefined,
    });
  }, [navigation, step, existing, goToCover, goToDetails]);

  useEffect(() => {
    if (step !== 'details' || suggested.length) return;
    let cancelled = false;
    suggestedSongs()
      .then((songs) => {
        if (!cancelled) setSuggested(songs);
      })
      .catch((e: unknown) => logger.warn('Loading suggested songs failed', e));
    return () => {
      cancelled = true;
    };
  }, [step, suggested.length]);

  const set = <K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  function toggleTag(key: string) {
    setValues((v) => {
      if (v.tags.includes(key)) return { ...v, tags: v.tags.filter((t) => t !== key) };
      if (v.tags.length >= EVENT_LIMITS.tagsMax) return v;
      return { ...v, tags: [...v.tags, key] };
    });
  }

  async function chooseImage() {
    setImageError(null);
    try {
      const uri = await pickPhoto('library', [16, 9]);
      if (uri) {
        setImageUri(uri);
        setRemoveImage(false);
      }
    } catch (e) {
      logger.warn('Choosing an event image failed', e);
      setImageError(
        e instanceof PhotoPermissionError ? e.message : 'We couldn’t open your photos.',
      );
    }
  }

  function submit(publish: boolean) {
    const result = validateEventForm(values, { existing });
    setErrors(result.errors);
    if (result.fields) {
      onSubmit({ fields: result.fields, publish, imageUri, removeImage });
    }
  }

  const status = existing?.status ?? 'draft';
  const hasImage = Boolean(imageUri) || (Boolean(existing?.image_path) && !removeImage);
  const startDefault = values.startsAt ?? nextHour();
  const hasErrors = Object.keys(errors).length > 0;
  const hasPin = values.locationLatitude != null && values.locationLongitude != null;
  const coverPath = removeImage ? null : (existing?.image_path ?? null);

  const whenSummary =
    values.startsAt && values.endsAt
      ? formatEventDay(values.startsAt, timeZone) +
        ', ' +
        formatEventTime(values.startsAt, timeZone) +
        ' – ' +
        formatEventTime(values.endsAt, timeZone)
      : values.startsAt
        ? formatEventDay(values.startsAt, timeZone) +
          ', ' +
          formatEventTime(values.startsAt, timeZone)
        : null;
  const locationSummary = values.locationName.trim()
    ? [values.locationName.trim(), values.locationAddress.trim()].filter(Boolean).join(' · ')
    : null;
  const tagSummary = values.tags.length
    ? interests
        .filter((i) => values.tags.includes(i.key))
        .map((i) => i.label)
        .join(', ') || values.tags.length + ' selected'
    : null;
  const attendanceSummary = [
    values.capacity.trim() ? 'Limit ' + values.capacity.trim() : 'No limit',
    values.registrationRequired ? 'Registration required' : 'Open to everyone',
  ].join(' · ');
  const sharingParts = [
    values.shareWithOtherCampuses ? 'Shared with other campuses' : null,
    values.alumniEvent
      ? values.reunionYear.trim()
        ? 'Alumni event · Class of ' + values.reunionYear.trim()
        : 'Alumni event'
      : null,
  ].filter(Boolean);
  const selectedHost = host?.choices.find((c) => c.id === host.selectedId) ?? null;
  const whenError = errors.startsAt ?? errors.endsAt;
  const locationError = errors.locationName ?? errors.locationAddress;

  const pad = { paddingHorizontal: horizontalPadding };
  const thumb = isWide ? 112 : 84;

  const coverActions = (
    <View
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'center' }}
    >
      <CoverAction
        icon={hasImage ? 'image-outline' : 'images-outline'}
        label={hasImage ? 'Change cover image' : 'Add cover image'}
        onPress={() => void chooseImage()}
        primary={!hasImage}
      />
      {hasImage ? (
        <CoverAction
          icon="trash-outline"
          label="Remove image"
          onPress={() => {
            setImageUri(null);
            setRemoveImage(Boolean(existing?.image_path));
          }}
        />
      ) : null}
    </View>
  );

  const footer = (children: ReactNode) => (
    <SafeAreaView
      edges={['bottom']}
      style={{
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border,
        backgroundColor: colors.background,
      }}
    >
      <View
        style={{
          paddingTop: spacing.md,
          paddingBottom: spacing.md,
          ...pad,
        }}
      >
        {children}
      </View>
    </SafeAreaView>
  );

  return (
    <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {step === 'cover' ? (
          <>
            <ScrollView
              testID="event-step-cover"
              contentContainerStyle={[
                { paddingTop: spacing.lg, paddingBottom: spacing.lg, gap: spacing.lg },
                pad,
              ]}
              keyboardShouldPersistTaps="handled"
            >
              {intro}
              <View
                style={{
                  width: '100%',
                  maxWidth: isWide ? Math.min(contentWidth(), 720) : undefined,
                  alignSelf: 'center',
                  gap: spacing.md,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={hasImage ? 'Change cover image' : 'Add cover image'}
                  onPress={() => void chooseImage()}
                >
                  <EventImage
                    path={coverPath}
                    localUri={imageUri}
                    category={values.category ?? 'community'}
                    title={values.title || 'New event'}
                    height={isWide ? 380 : Math.round((contentWidth() * 9) / 16)}
                  />
                </Pressable>
                {coverActions}
                {imageError ? <Notice tone="error" message={imageError} /> : null}
                <Text variant="caption" color="textMuted" style={{ textAlign: 'center' }}>
                  {hasImage
                    ? 'This is the cover people see on Events, Home and the event page.'
                    : 'A cover photo is optional. Without one, your event shows a category icon.'}
                </Text>
              </View>
            </ScrollView>
            {footer(<Button label="Next" onPress={goToDetails} testID="event-step-next" />)}
          </>
        ) : (
          <>
            <ScrollView
              testID="event-step-details"
              contentContainerStyle={{ paddingBottom: spacing.lg }}
              keyboardShouldPersistTaps="handled"
            >
              {/* Small cover preview beside the title and description, like Instagram's caption row. */}
              <View
                style={[
                  {
                    flexDirection: 'row',
                    gap: spacing.md,
                    paddingTop: spacing.lg,
                    paddingBottom: spacing.md,
                  },
                  pad,
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Change cover photo"
                  onPress={goToCover}
                >
                  <EventImage
                    path={coverPath}
                    localUri={imageUri}
                    category={values.category ?? 'community'}
                    title={values.title || 'New event'}
                    width={thumb}
                    height={thumb}
                  />
                </Pressable>
                <View style={{ flex: 1, gap: spacing.xs }}>
                  <Input
                    label="Title"
                    value={values.title}
                    onChangeText={(t) => set('title', t)}
                    maxLength={EVENT_LIMITS.titleMax}
                    error={errors.title}
                    placeholder="Event title"
                  />
                </View>
              </View>
              <View style={[pad, { paddingBottom: spacing.md }]}>
                <Input
                  label="Description"
                  hint="Say what it is and where to find it. People see this on the event page."
                  value={values.description}
                  onChangeText={(t) => set('description', t)}
                  multiline
                  maxLength={EVENT_LIMITS.descriptionMax}
                  style={{ minHeight: 92, textAlignVertical: 'top', paddingTop: spacing.sm }}
                  error={errors.description}
                  placeholder="Add a description…"
                />
              </View>

              <DetailRow
                testID="event-row-audio"
                icon="musical-notes-outline"
                label="Add audio"
                value={values.song ? values.song.trackName + ' · ' + values.song.artistName : null}
                placeholder="Add a song"
                onPress={() => setSongSearchOpen(true)}
              />
              {values.song ? (
                <View style={[pad, { paddingBottom: spacing.sm }]}>
                  <SongCard
                    testID="event-form-song"
                    song={values.song}
                    compact
                    onRemove={() => set('song', null)}
                  />
                </View>
              ) : suggested.length ? (
                <ChipStrip label="Suggested songs">
                  {suggested.map((song) => (
                    <Chip
                      key={song.trackId}
                      label={song.trackName + ' · ' + song.artistName}
                      selected={false}
                      onPress={() => set('song', song)}
                    />
                  ))}
                </ChipStrip>
              ) : null}
              <DetailRow
                testID="event-row-when"
                icon="calendar-outline"
                label="Date & time"
                value={whenSummary}
                placeholder="Add date and time"
                error={whenError}
                onPress={() => setSheet('when')}
              />
              <DetailRow
                testID="event-row-location"
                icon="location-outline"
                label="Location"
                value={locationSummary}
                placeholder="Add location"
                error={locationError}
                onPress={() => setSheet('location')}
              />
              {recent.length ? (
                <ChipStrip>
                  {recent.map((r) => (
                    <Chip
                      key={r.name + '|' + r.address}
                      role="radio"
                      label={r.name}
                      selected={
                        values.locationName.trim() === r.name &&
                        values.locationAddress.trim() === r.address
                      }
                      onPress={() =>
                        setValues((v) => ({
                          ...v,
                          locationName: r.name,
                          locationAddress: r.address,
                          locationLatitude: r.latitude,
                          locationLongitude: r.longitude,
                        }))
                      }
                    />
                  ))}
                </ChipStrip>
              ) : null}
              <DetailRow
                testID="event-row-category"
                icon="pricetag-outline"
                label="Category"
                value={values.category ? categoryLabel(values.category) : null}
                placeholder="Choose a category"
                error={errors.category}
                onPress={() => setSheet('category')}
              />
              <ChipStrip label="Category">
                {EVENT_CATEGORIES.map((c) => (
                  <Chip
                    key={c.value}
                    role="radio"
                    label={c.label}
                    accent={categoryAccent(c.value)}
                    selected={values.category === c.value}
                    onPress={() => set('category', c.value)}
                  />
                ))}
              </ChipStrip>
              {host && host.choices.length ? (
                <>
                  <DetailRow
                    testID="event-row-host"
                    icon="people-circle-outline"
                    label="Hosted by"
                    value={selectedHost?.label ?? null}
                    placeholder="Choose who hosts"
                    onPress={() => setSheet('host')}
                  />
                  <ChipStrip label="Hosted by">
                    {host.choices.map((c) => (
                      <Chip
                        key={c.id ?? 'self'}
                        role="radio"
                        label={c.label}
                        selected={host.selectedId === c.id}
                        onPress={() => host.onChange(c.id)}
                      />
                    ))}
                  </ChipStrip>
                  {host.helper ? (
                    <Text
                      variant="caption"
                      color="textMuted"
                      style={[pad, { paddingBottom: spacing.sm }]}
                    >
                      {host.helper}
                    </Text>
                  ) : null}
                </>
              ) : null}
              {hostError ? (
                <Text
                  variant="caption"
                  color="textMuted"
                  style={[pad, { paddingBottom: spacing.sm }]}
                >
                  {hostError} You can still host as yourself.
                </Text>
              ) : null}

              <View style={[pad, { paddingTop: spacing.md, paddingBottom: spacing.xs }]}>
                <Text variant="label" color="textMuted">
                  More options
                </Text>
              </View>
              <DetailRow
                testID="event-advanced-map-pin"
                icon="map-outline"
                label="Map pin"
                value={hasPin ? 'Pin dropped' : null}
                placeholder="Show the exact spot on the map"
                onPress={() => setSheet('map')}
              />
              <DetailRow
                testID="event-advanced-tags"
                icon="pricetags-outline"
                label="Tags"
                value={tagSummary}
                placeholder="Help people with these interests find it"
                badge={values.tags.length ? String(values.tags.length) : undefined}
                error={errors.tags}
                onPress={() => setSheet('tags')}
              />
              <DetailRow
                testID="event-advanced-attendance"
                icon="people-outline"
                label="Attendance"
                value={
                  values.capacity.trim() || values.registrationRequired ? attendanceSummary : null
                }
                placeholder={attendanceSummary}
                error={errors.capacity}
                onPress={() => setSheet('attendance')}
              />
              <DetailRow
                testID="event-advanced-sharing"
                icon="globe-outline"
                label={hostKind === 'university' ? 'Sharing & alumni' : 'Sharing'}
                value={sharingParts.length ? sharingParts.join(' · ') : null}
                placeholder={
                  hostKind === 'university'
                    ? 'Other campuses and alumni events'
                    : 'Show it to other campuses'
                }
                error={errors.reunionYear}
                onPress={() => setSheet('sharing')}
              />
              <DetailRow
                testID="event-advanced-tickets"
                icon="ticket-outline"
                label="Ticket link"
                value={values.ticketUrl.trim() || null}
                placeholder="Link to Posh, Eventbrite or another site"
                error={errors.ticketUrl}
                onPress={() => setSheet('tickets')}
              />

              <View style={[pad, { paddingTop: spacing.lg, gap: spacing.sm }]}>
                <Notice message={audienceText(hostKind)} />
                {status === 'published' ? (
                  <Notice message="People going are notified when you change the time or place." />
                ) : null}
                {hasErrors ? <Notice tone="error" message="Check the highlighted fields." /> : null}
                {error ? <Notice tone="error" message={error} /> : null}
              </View>
            </ScrollView>
            {footer(
              status === 'published' ? (
                <Button label="Save changes" loading={saving} onPress={() => submit(true)} />
              ) : (
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Save draft"
                      variant="outline"
                      disabled={saving}
                      onPress={() => submit(false)}
                    />
                  </View>
                  <View style={{ flex: 1.6 }}>
                    <Button label="Post" loading={saving} onPress={() => submit(true)} />
                  </View>
                </View>
              ),
            )}
          </>
        )}
      </KeyboardAvoidingView>

      <SongSearchScreen
        visible={songSearchOpen}
        selected={values.song ?? null}
        onSelect={(song) => set('song', song)}
        onClose={() => setSongSearchOpen(false)}
      />

      <EditorSheet visible={sheet === 'when'} title="Date & time" onClose={() => setSheet(null)}>
        <DateTimeField
          label="Starts"
          value={values.startsAt}
          defaultValue={startDefault}
          timeZone={timeZone}
          error={errors.startsAt}
          onChange={(d) => {
            setValues((v) => {
              // Keep the same length when moving the start.
              const length =
                v.startsAt && v.endsAt ? v.endsAt.getTime() - v.startsAt.getTime() : 2 * 3600000;
              return {
                ...v,
                startsAt: d,
                endsAt: new Date(d.getTime() + Math.max(length, 15 * 60000)),
              };
            });
          }}
        />
        <DateTimeField
          label="Ends"
          value={values.endsAt}
          defaultValue={new Date(startDefault.getTime() + 2 * 3600000)}
          timeZone={timeZone}
          error={errors.endsAt}
          onChange={(d) => set('endsAt', d)}
        />
      </EditorSheet>

      <EditorSheet visible={sheet === 'location'} title="Location" onClose={() => setSheet(null)}>
        <Input
          label="Location"
          value={values.locationName}
          onChangeText={(t) => set('locationName', t)}
          placeholder="e.g. Student Center Ballroom"
          maxLength={EVENT_LIMITS.locationMax}
          error={errors.locationName}
        />
        <Input
          label="Address"
          value={values.locationAddress}
          onChangeText={(t) => set('locationAddress', t)}
          maxLength={EVENT_LIMITS.addressMax}
          error={errors.locationAddress}
          hint="Street address, used for directions in Maps and shown on the event page."
        />
        {recent.length ? (
          <View style={{ gap: spacing.sm }}>
            <Text variant="label">Recent places</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {recent.map((r) => (
                <Chip
                  key={r.name + '|' + r.address}
                  role="radio"
                  label={r.name}
                  selected={
                    values.locationName.trim() === r.name &&
                    values.locationAddress.trim() === r.address
                  }
                  onPress={() =>
                    setValues((v) => ({
                      ...v,
                      locationName: r.name,
                      locationAddress: r.address,
                      locationLatitude: r.latitude,
                      locationLongitude: r.longitude,
                    }))
                  }
                />
              ))}
            </View>
          </View>
        ) : null}
      </EditorSheet>

      <EditorSheet visible={sheet === 'category'} title="Category" onClose={() => setSheet(null)}>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Category"
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
        >
          {EVENT_CATEGORIES.map((c) => (
            <Chip
              key={c.value}
              role="radio"
              label={c.label}
              accent={categoryAccent(c.value)}
              selected={values.category === c.value}
              onPress={() => set('category', c.value)}
            />
          ))}
        </View>
      </EditorSheet>

      {host ? (
        <EditorSheet visible={sheet === 'host'} title="Hosted by" onClose={() => setSheet(null)}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {host.choices.map((c) => (
              <Chip
                key={c.id ?? 'self'}
                role="radio"
                label={c.label}
                selected={host.selectedId === c.id}
                onPress={() => host.onChange(c.id)}
              />
            ))}
          </View>
          {host.helper ? (
            <Text variant="caption" color="textMuted">
              {host.helper}
            </Text>
          ) : null}
        </EditorSheet>
      ) : null}

      <EditorSheet visible={sheet === 'map'} title="Map pin" onClose={() => setSheet(null)}>
        <LocationPinPicker
          testID="event-form-pin-picker"
          value={
            hasPin
              ? {
                  latitude: values.locationLatitude as number,
                  longitude: values.locationLongitude as number,
                }
              : null
          }
          campus={campusPoint}
          allowClear
          hint="Tap the map or drag the pin so attendees see the exact spot on the event page."
          onChange={(pt) => {
            setValues((v) => ({
              ...v,
              locationLatitude: pt?.latitude ?? null,
              locationLongitude: pt?.longitude ?? null,
            }));
          }}
        />
      </EditorSheet>

      <EditorSheet visible={sheet === 'tags'} title="Tags" onClose={() => setSheet(null)}>
        <TagPicker
          interests={interests}
          selected={values.tags}
          max={EVENT_LIMITS.tagsMax}
          category={values.category}
          onToggle={toggleTag}
        />
      </EditorSheet>

      <EditorSheet
        visible={sheet === 'attendance'}
        title="Attendance"
        onClose={() => setSheet(null)}
      >
        <Input
          label="Capacity (optional)"
          value={values.capacity}
          onChangeText={(t) => set('capacity', t.replace(/[^0-9]/g, ''))}
          keyboardType="number-pad"
          placeholder="No limit"
          error={errors.capacity}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1, gap: spacing.xxs }}>
            <Text variant="bodyStrong">Require registration</Text>
            <Text variant="caption" color="textMuted">
              Members tap Register instead of I’m Going. Both count toward capacity.
            </Text>
          </View>
          <Toggle
            label="Require registration"
            value={values.registrationRequired}
            onValueChange={(v) => set('registrationRequired', v)}
          />
        </View>
      </EditorSheet>

      <EditorSheet
        visible={sheet === 'sharing'}
        title={hostKind === 'university' ? 'Sharing & alumni' : 'Sharing'}
        onClose={() => setSheet(null)}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <View style={{ flex: 1, gap: spacing.xxs }}>
            <Text variant="bodyStrong">Share with other campuses</Text>
            <Text variant="caption" color="textMuted">
              Shows this event in Next Door at other universities on Get Active. People there can
              see and like it, and filter by distance; RSVPs stay with your school.
            </Text>
          </View>
          <Toggle
            label="Share with other campuses"
            value={values.shareWithOtherCampuses}
            onValueChange={(v) => set('shareWithOtherCampuses', v)}
          />
        </View>
        {hostKind === 'university' ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <Text variant="bodyStrong">Alumni event</Text>
                <Text variant="caption" color="textMuted">
                  Homecoming, a reunion or an alumni panel. It’s listed in the Alumni hub for alumni
                  of your school, and everyone at your school can still see it.
                </Text>
              </View>
              <Toggle
                label="Alumni event"
                value={values.alumniEvent}
                onValueChange={(v) => set('alumniEvent', v)}
              />
            </View>
            {values.alumniEvent ? (
              <Input
                label="Reunion class year (optional)"
                value={values.reunionYear}
                onChangeText={(t) => set('reunionYear', t.replace(/[^0-9]/g, ''))}
                placeholder="e.g. 2015"
                keyboardType="number-pad"
                maxLength={4}
                error={errors.reunionYear}
                hint="Alumni from that class see it marked as their reunion."
              />
            ) : null}
          </>
        ) : null}
      </EditorSheet>

      <EditorSheet visible={sheet === 'tickets'} title="Ticket link" onClose={() => setSheet(null)}>
        <Input
          label="Ticket link (optional)"
          value={values.ticketUrl}
          onChangeText={(t) => set('ticketUrl', t)}
          placeholder="https://"
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={EVENT_LIMITS.ticketUrlMax}
          error={errors.ticketUrl}
          hint="Selling tickets on Posh, Eventbrite or another site? Paste the link. Get Active doesn’t handle payments."
        />
      </EditorSheet>
    </SafeAreaView>
  );
}

function HeaderNext({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Next"
      hitSlop={10}
      onPress={onPress}
      style={{ paddingHorizontal: 8, paddingVertical: 4 }}
    >
      <Text variant="bodyStrong" style={{ color: colors.brand }}>
        Next
      </Text>
    </Pressable>
  );
}

function HeaderBack({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={10}
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingRight: 8 }}
    >
      <Ionicons name="chevron-back" size={22} color={colors.text} />
      <Text variant="bodyStrong">Back</Text>
    </Pressable>
  );
}

/** Full-width tappable row: icon, label, chosen value (or placeholder) and a chevron. */
function DetailRow({
  icon,
  label,
  value,
  placeholder,
  error,
  badge,
  testID,
  onPress,
}: {
  icon: IconName;
  label: string;
  value: string | null;
  placeholder: string;
  error?: string;
  badge?: string;
  testID?: string;
  onPress: () => void;
}) {
  const { colors, spacing, minTouchTarget } = useTheme();
  const { horizontalPadding } = useResponsive();
  return (
    <View>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label + ', ' + (value ?? placeholder) + (error ? ', ' + error : '')}
        accessibilityHint={error}
        onPress={onPress}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: minTouchTarget + 8,
          paddingHorizontal: horizontalPadding,
          paddingVertical: spacing.sm,
          gap: spacing.md,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
        })}
      >
        <Ionicons name={icon} size={24} color={error ? colors.danger : colors.text} />
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="body">{label}</Text>
          {value ? (
            <Text variant="caption" color="textSecondary" numberOfLines={2}>
              {value}
            </Text>
          ) : null}
        </View>
        {!value ? (
          <Text
            variant="body"
            color={error ? 'danger' : 'textMuted'}
            numberOfLines={1}
            style={{ maxWidth: '45%', textAlign: 'right' }}
          >
            {placeholder}
          </Text>
        ) : null}
        {badge ? (
          <Text variant="caption" color="brand" style={{ fontWeight: '700' }}>
            {badge}
          </Text>
        ) : null}
        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
      </Pressable>
      {error ? (
        <Text
          variant="caption"
          color="danger"
          style={{ paddingHorizontal: horizontalPadding, paddingBottom: spacing.sm }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** Horizontal quick-pick chips under a row, like Instagram's suggested locations. */
function ChipStrip({ children, label }: { children: ReactNode; label?: string }) {
  const { spacing } = useTheme();
  const { horizontalPadding } = useResponsive();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole={label ? 'radiogroup' : undefined}
      accessibilityLabel={label}
      contentContainerStyle={{
        flexDirection: 'row',
        gap: spacing.sm,
        paddingHorizontal: horizontalPadding,
        paddingBottom: spacing.sm,
      }}
    >
      {children}
    </ScrollView>
  );
}

/** Bottom sheet that edits one detail; Done closes it and keeps the change. */
function EditorSheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { colors, radius, spacing } = useTheme();
  const { horizontalPadding, isWide } = useResponsive();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1, justifyContent: 'flex-end' }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Close ' + title}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}
        />
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: colors.background,
            borderTopLeftRadius: radius.lg,
            borderTopRightRadius: radius.lg,
            maxHeight: '88%',
            width: '100%',
            alignSelf: 'center',
            ...(isWide
              ? { maxWidth: 720, borderRadius: radius.lg, marginBottom: spacing.lg }
              : null),
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: horizontalPadding,
              paddingTop: spacing.lg,
              paddingBottom: spacing.sm,
            }}
          >
            <Text variant="heading" accessibilityRole="header">
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Done"
              hitSlop={10}
              onPress={onClose}
            >
              <Text variant="bodyStrong" style={{ color: colors.brand }}>
                Done
              </Text>
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: horizontalPadding,
              paddingBottom: spacing.xl,
              gap: spacing.md,
            }}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Pill action under the cover image. */
function CoverAction({
  icon,
  label,
  onPress,
  primary = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.xs,
        minHeight: 40,
        paddingHorizontal: spacing.lg,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: primary ? colors.brand : colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : primary ? colors.brandSoft : colors.surface,
      })}
    >
      <Ionicons name={icon} size={16} color={primary ? colors.brand : colors.text} />
      <Text variant="bodyStrong" style={primary ? { color: colors.brand } : undefined}>
        {label}
      </Text>
    </Pressable>
  );
}
