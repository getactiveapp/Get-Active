import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Chip } from '@/components/chip';
import { LocationPinPicker } from '@/components/maps';
import { DateTimeField } from '@/components/date-time-field';
import { TagPicker } from '@/components/tag-picker';
import { Toggle } from '@/components/toggle';
import { EventImage } from '@/components/event-image';
import { Button, CollapsibleSection, Input, Notice, Text } from '@/components/ui';
import {
  EVENT_CATEGORIES,
  EVENT_LIMITS,
  audienceText,
  useCampus,
  validateEventForm,
  type EventFields,
  type EventFormErrors,
  type EventFormValues,
} from '@/features/events';
import { PhotoPermissionError, pickPhoto } from '@/features/profile';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';
import type { Event, EventHostKind, Interest } from '@/types/database';

export interface EventFormSubmit {
  fields: EventFields;
  publish: boolean;
  /** New local image to upload, if one was picked. */
  imageUri: string | null;
  /** The existing image should be removed. */
  removeImage: boolean;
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
}

function nextHour(): Date {
  const d = new Date(Date.now() + 86400000);
  d.setMinutes(0, 0, 0);
  return d;
}

export function EventForm({
  initial,
  existing,
  interests,
  timeZone,
  hostKind,
  saving,
  error,
  onSubmit,
}: EventFormProps) {
  const { spacing, colors, radius } = useTheme();
  const campus = useCampus();
  const campusPoint =
    campus.university?.latitude != null && campus.university?.longitude != null
      ? {
          latitude: Number(campus.university.latitude),
          longitude: Number(campus.university.longitude),
        }
      : null;
  const [values, setValues] = useState<EventFormValues>(initial);
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [openGroup, setOpenGroup] = useState<AdvancedGroup | null>(null);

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
    if (result.fields) onSubmit({ fields: result.fields, publish, imageUri, removeImage });
  }

  const status = existing?.status ?? 'draft';
  const hasImage = Boolean(imageUri) || (Boolean(existing?.image_path) && !removeImage);
  const startDefault = values.startsAt ?? nextHour();
  const hasErrors = Object.keys(errors).length > 0;
  const hasPin = values.locationLatitude != null && values.locationLongitude != null;
  const advancedError: AdvancedGroup | 'address' | null = errors.capacity
    ? 'attendance'
    : errors.reunionYear
      ? 'sharing'
      : errors.ticketUrl
        ? 'tickets'
        : errors.locationAddress
          ? 'address'
          : null;
  // A validation error opens the group that holds the highlighted field.
  const shownGroup: AdvancedGroup | null =
    advancedError && advancedError !== 'address' ? advancedError : openGroup;
  const attendanceSummary = [
    values.capacity.trim() ? 'Limit ' + values.capacity.trim() : 'No limit',
    values.registrationRequired ? 'Registration required' : 'Open to everyone',
    values.requireDoorCode ? 'Door code on' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const sharingParts = [
    values.shareWithOtherCampuses ? 'Shared with other campuses' : null,
    values.alumniEvent
      ? values.reunionYear.trim()
        ? 'Alumni event · Class of ' + values.reunionYear.trim()
        : 'Alumni event'
      : null,
  ].filter(Boolean);
  const sharingSummary = sharingParts.length
    ? sharingParts.join(' · ')
    : hostKind === 'university'
      ? 'Other campuses and alumni events'
      : 'Show it to other campuses';
  const advancedCount =
    (hasPin ? 1 : 0) +
    (values.tags.length ? 1 : 0) +
    (values.capacity.trim() || values.registrationRequired || values.requireDoorCode ? 1 : 0) +
    (values.shareWithOtherCampuses || values.alumniEvent ? 1 : 0) +
    (values.ticketUrl.trim() ? 1 : 0);
  const advancedSummary = advancedCount
    ? advancedCount + ' set · Map pin, tags, attendance, sharing & tickets'
    : 'Optional: map pin, tags, attendance, sharing & tickets';

  const hasAdvancedDefaults = Boolean(
    initial.locationLatitude != null ||
    initial.locationLongitude != null ||
    initial.tags.length > 0 ||
    initial.capacity.trim() ||
    initial.registrationRequired ||
    initial.requireDoorCode ||
    initial.shareWithOtherCampuses ||
    initial.alumniEvent ||
    initial.reunionYear.trim() ||
    initial.ticketUrl.trim(),
  );

  return (
    <View style={{ gap: spacing.md }}>
      <View>
        <EventImage
          path={removeImage ? null : (existing?.image_path ?? null)}
          localUri={imageUri}
          category={values.category ?? 'community'}
          title={values.title || 'New event'}
          height={124}
        />
        <View
          style={{
            position: 'absolute',
            right: spacing.sm,
            bottom: spacing.sm,
            flexDirection: 'row',
            gap: spacing.sm,
          }}
        >
          <CoverAction
            icon={hasImage ? 'image-outline' : 'camera-outline'}
            label={hasImage ? 'Change cover image' : 'Add cover image'}
            onPress={() => void chooseImage()}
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
        {imageError ? <Notice tone="error" message={imageError} /> : null}
      </View>

      <Input
        label="Title"
        value={values.title}
        onChangeText={(t) => set('title', t)}
        maxLength={EVENT_LIMITS.titleMax}
        error={errors.title}
      />
      <Input
        label="Description"
        hint="Say what it is and where to find it. People see this on the event page."
        value={values.description}
        onChangeText={(t) => set('description', t)}
        multiline
        maxLength={EVENT_LIMITS.descriptionMax}
        style={{ minHeight: 92, textAlignVertical: 'top', paddingTop: spacing.sm }}
        error={errors.description}
      />

      <View
        style={{ gap: spacing.sm }}
        accessibilityRole="radiogroup"
        accessibilityLabel="Category"
      >
        <Text variant="label">Category</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -spacing.lg }}
          contentContainerStyle={{
            flexDirection: 'row',
            gap: spacing.sm,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.xxs,
          }}
        >
          {EVENT_CATEGORIES.map((c) => (
            <Chip
              key={c.value}
              role="radio"
              label={c.label}
              selected={values.category === c.value}
              onPress={() => set('category', c.value)}
            />
          ))}
        </ScrollView>
        {errors.category ? (
          <Text variant="caption" color="danger">
            {errors.category}
          </Text>
        ) : null}
      </View>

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

      <View style={{ gap: spacing.sm }}>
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
      </View>
      <CollapsibleSection
        testID="event-form-advanced-options"
        title="Advanced options"
        subtitle={advancedSummary}
        defaultExpanded={hasAdvancedDefaults}
        forceExpanded={advancedError !== null && advancedError !== 'address'}
      >
        <Text variant="caption" color="textMuted">
          Everything here is optional. Tap a row to change it.
        </Text>
        <View
          style={{
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
            borderRadius: radius.lg,
            overflow: 'hidden',
          }}
        >
          <AdvancedGroupRow
            testID="event-advanced-map-pin"
            icon="location-outline"
            title="Map pin"
            summary={hasPin ? 'Pin dropped' : 'Show the exact spot on the map'}
            active={hasPin}
            expanded={shownGroup === 'map'}
            onPress={() => setOpenGroup(shownGroup === 'map' ? null : 'map')}
          >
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
          </AdvancedGroupRow>

          <AdvancedGroupRow
            testID="event-advanced-tags"
            icon="pricetags-outline"
            title="Tags"
            summary={
              values.tags.length
                ? interests
                    .filter((i) => values.tags.includes(i.key))
                    .map((i) => i.label)
                    .join(', ') || values.tags.length + ' selected'
                : 'Help people with these interests find it'
            }
            active={values.tags.length > 0}
            badge={values.tags.length ? String(values.tags.length) : undefined}
            expanded={shownGroup === 'tags'}
            onPress={() => setOpenGroup(shownGroup === 'tags' ? null : 'tags')}
          >
            <TagPicker
              interests={interests}
              selected={values.tags}
              max={EVENT_LIMITS.tagsMax}
              category={values.category}
              onToggle={toggleTag}
            />
          </AdvancedGroupRow>

          <AdvancedGroupRow
            testID="event-advanced-attendance"
            icon="people-outline"
            title="Attendance"
            summary={attendanceSummary}
            active={
              Boolean(values.capacity.trim()) ||
              values.registrationRequired ||
              values.requireDoorCode
            }
            expanded={shownGroup === 'attendance'}
            onPress={() => setOpenGroup(shownGroup === 'attendance' ? null : 'attendance')}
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
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <Text variant="bodyStrong">Require door code</Text>
                <Text variant="caption" color="textMuted">
                  Attendees enter a rotating 6-digit code from your host screen in addition to GPS
                  check-in.
                </Text>
              </View>
              <Toggle
                label="Require door code"
                value={values.requireDoorCode}
                onValueChange={(v) => set('requireDoorCode', v)}
              />
            </View>
          </AdvancedGroupRow>

          <AdvancedGroupRow
            testID="event-advanced-sharing"
            icon="globe-outline"
            title={hostKind === 'university' ? 'Sharing & alumni' : 'Sharing'}
            summary={sharingSummary}
            active={values.shareWithOtherCampuses || values.alumniEvent}
            expanded={shownGroup === 'sharing'}
            onPress={() => setOpenGroup(shownGroup === 'sharing' ? null : 'sharing')}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <Text variant="bodyStrong">Share with other campuses</Text>
                <Text variant="caption" color="textMuted">
                  Shows this event in Next Door at other universities on Get Active. People there
                  can see and like it, and filter by distance; RSVPs stay with your school.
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
                      Homecoming, a reunion or an alumni panel. It’s listed in the Alumni hub for
                      alumni of your school, and everyone at your school can still see it.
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
          </AdvancedGroupRow>

          <AdvancedGroupRow
            testID="event-advanced-tickets"
            icon="ticket-outline"
            title="Ticket link"
            summary={
              values.ticketUrl.trim()
                ? values.ticketUrl.trim()
                : 'Link to Posh, Eventbrite or another site'
            }
            active={Boolean(values.ticketUrl.trim())}
            last
            expanded={shownGroup === 'tickets'}
            onPress={() => setOpenGroup(shownGroup === 'tickets' ? null : 'tickets')}
          >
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
          </AdvancedGroupRow>
        </View>
      </CollapsibleSection>

      <Notice message={audienceText(hostKind)} />
      {status === 'published' ? (
        <Notice message="People going are notified when you change the time or place." />
      ) : null}
      {hasErrors ? <Notice tone="error" message="Check the highlighted fields." /> : null}
      {error ? <Notice tone="error" message={error} /> : null}

      {status === 'published' ? (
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
          <View style={{ flex: 1.4 }}>
            <Button label="Publish event" loading={saving} onPress={() => submit(true)} />
          </View>
        </View>
      )}
    </View>
  );
}

type AdvancedGroup = 'map' | 'tags' | 'attendance' | 'sharing' | 'tickets';

interface AdvancedGroupRowProps {
  icon: ComponentProps<typeof Ionicons>['name'];
  title: string;
  summary: string;
  active: boolean;
  badge?: string;
  expanded: boolean;
  last?: boolean;
  testID?: string;
  onPress: () => void;
  children: ReactNode;
}

/** Compact summary row inside Advanced options; tap to reveal that group’s controls. */
function AdvancedGroupRow({
  icon,
  title,
  summary,
  active,
  badge,
  expanded,
  last = false,
  testID,
  onPress,
  children,
}: AdvancedGroupRowProps) {
  const { colors, radius, spacing, minTouchTarget } = useTheme();
  return (
    <View
      style={
        last
          ? undefined
          : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }
      }
    >
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={title + ', ' + summary}
        onPress={onPress}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: minTouchTarget + 8,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          gap: spacing.md,
          backgroundColor: pressed
            ? colors.surfaceAlt
            : expanded
              ? colors.surfaceAlt
              : 'transparent',
        })}
      >
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: active ? colors.brandSoft : colors.surfaceAlt,
          }}
        >
          <Ionicons name={icon} size={17} color={active ? colors.brand : colors.textSecondary} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">{title}</Text>
          <Text variant="caption" color={active ? 'text' : 'textMuted'} numberOfLines={1}>
            {summary}
          </Text>
        </View>
        {badge ? (
          <View
            style={{
              minWidth: 22,
              height: 22,
              paddingHorizontal: 6,
              borderRadius: radius.pill,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.primary,
            }}
          >
            <Text variant="caption" style={{ color: colors.onPrimary, fontWeight: '700' }}>
              {badge}
            </Text>
          </View>
        ) : active ? (
          <Ionicons name="checkmark-circle" size={18} color={colors.brand} />
        ) : null}
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={colors.textMuted}
        />
      </Pressable>
      {expanded ? (
        <View style={{ paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.md }}>
          {children}
        </View>
      ) : null}
    </View>
  );
}

/** Compact pill action drawn on top of the cover image, so the cover needs no button row. */
function CoverAction({
  icon,
  label,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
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
        minHeight: 36,
        paddingHorizontal: spacing.md,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceAlt : colors.surface,
      })}
    >
      <Ionicons name={icon} size={16} color={colors.text} />
      <Text variant="caption" style={{ fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}
