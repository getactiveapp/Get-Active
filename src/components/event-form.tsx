import { useState } from 'react';
import { View } from 'react-native';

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
  const { spacing } = useTheme();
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
  const hasAdvancedDefaults = Boolean(
    initial.locationAddress.trim() ||
    initial.locationLatitude != null ||
    initial.locationLongitude != null ||
    initial.tags.length > 0 ||
    initial.capacity.trim() ||
    initial.registrationRequired ||
    initial.shareWithOtherCampuses ||
    initial.alumniEvent ||
    initial.reunionYear.trim() ||
    initial.ticketUrl.trim(),
  );

  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.sm }}>
        <EventImage
          path={removeImage ? null : (existing?.image_path ?? null)}
          localUri={imageUri}
          category={values.category ?? 'community'}
          title={values.title || 'New event'}
          height={160}
        />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button
            label={hasImage ? 'Change cover image' : 'Add cover image'}
            variant="outline"
            size="md"
            fullWidth={false}
            onPress={() => void chooseImage()}
          />
          {hasImage ? (
            <Button
              label="Remove image"
              variant="ghost"
              size="md"
              fullWidth={false}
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
        style={{ minHeight: 120, textAlignVertical: 'top', paddingTop: spacing.sm }}
        error={errors.description}
      />

      <View
        style={{ gap: spacing.sm }}
        accessibilityRole="radiogroup"
        accessibilityLabel="Category"
      >
        <Text variant="label">Category</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {EVENT_CATEGORIES.map((c) => (
            <Chip
              key={c.value}
              role="radio"
              label={c.label}
              selected={values.category === c.value}
              onPress={() => set('category', c.value)}
            />
          ))}
        </View>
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

      <Input
        label="Location"
        value={values.locationName}
        onChangeText={(t) => set('locationName', t)}
        placeholder="e.g. Student Center Ballroom"
        maxLength={EVENT_LIMITS.locationMax}
        error={errors.locationName}
      />
      <CollapsibleSection
        testID="event-form-advanced-options"
        title="Advanced options"
        subtitle="Address, map pin, tags, capacity, tickets & sharing"
        defaultExpanded={hasAdvancedDefaults}
        forceExpanded={Boolean(
          errors.locationAddress || errors.capacity || errors.reunionYear || errors.ticketUrl,
        )}
      >
        <Input
          label="Address"
          value={values.locationAddress}
          onChangeText={(t) => set('locationAddress', t)}
          maxLength={EVENT_LIMITS.addressMax}
          error={errors.locationAddress}
          hint="Street address, used for directions in Maps and shown on the event page."
        />
        <View style={{ gap: spacing.xs }}>
          <Text variant="label">Pin on map (optional)</Text>
          <LocationPinPicker
            testID="event-form-pin-picker"
            value={
              values.locationLatitude != null && values.locationLongitude != null
                ? { latitude: values.locationLatitude, longitude: values.locationLongitude }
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
        </View>
        <TagPicker
          interests={interests}
          selected={values.tags}
          max={EVENT_LIMITS.tagsMax}
          category={values.category}
          onToggle={toggleTag}
        />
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
        <>
          <Button label="Publish event" loading={saving} onPress={() => submit(true)} />
          <Button
            label="Save draft"
            variant="outline"
            disabled={saving}
            onPress={() => submit(false)}
          />
        </>
      )}
    </View>
  );
}
