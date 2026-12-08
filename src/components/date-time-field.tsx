import DateTimePicker, {
  DateTimePickerAndroid,
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { Platform, Pressable, View } from 'react-native';

import { Text } from '@/components/ui';
import {
  formatEventDay,
  formatEventTime,
  fromPickerDate,
  toPickerDate,
  zoneAbbreviation,
} from '@/features/events';
import { useTheme } from '@/theme';

export interface DateTimeFieldProps {
  label: string;
  /** The chosen instant, or null. */
  value: Date | null;
  /** Used when nothing is chosen yet. */
  defaultValue: Date;
  onChange: (value: Date) => void;
  /** Campus time zone: the picker shows and returns campus wall-clock time. */
  timeZone: string;
  error?: string;
}

/** Date + time picker in campus time (iOS inline compact picker, Android dialogs). */
export function DateTimeField({
  label,
  value,
  defaultValue,
  onChange,
  timeZone,
  error,
}: DateTimeFieldProps) {
  const { colors, radius, spacing, minTouchTarget, scheme } = useTheme();
  const current = value ?? defaultValue;
  const pickerValue = toPickerDate(current, timeZone);
  const zone = zoneAbbreviation(timeZone, current);

  function openAndroid() {
    DateTimePickerAndroid.open({
      value: pickerValue,
      mode: 'date',
      onChange: (event: DateTimePickerEvent, date?: Date) => {
        if (event.type !== 'set' || !date) return;
        DateTimePickerAndroid.open({
          value: date,
          mode: 'time',
          onChange: (timeEvent: DateTimePickerEvent, time?: Date) => {
            if (timeEvent.type !== 'set' || !time) return;
            onChange(fromPickerDate(time, timeZone));
          },
        });
      },
    });
  }

  return (
    <View style={{ gap: spacing.xs }}>
      <Text variant="label">
        {label} ({zone})
      </Text>
      {Platform.OS === 'ios' && value ? (
        <View style={{ flexDirection: 'row' }}>
          <DateTimePicker
            accessibilityLabel={label}
            value={pickerValue}
            mode="datetime"
            display="compact"
            themeVariant={scheme}
            minuteInterval={5}
            onChange={(_event: DateTimePickerEvent, date?: Date) => {
              if (date) onChange(fromPickerDate(date, timeZone));
            }}
          />
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={error}
          // iOS: the first tap sets a starting value and shows the inline picker.
          onPress={Platform.OS === 'ios' ? () => onChange(current) : openAndroid}
          style={{
            minHeight: minTouchTarget,
            borderRadius: radius.md,
            borderWidth: 1.5,
            borderColor: error ? colors.danger : colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: spacing.md,
            justifyContent: 'center',
          }}
        >
          <Text color={value ? 'text' : 'textMuted'}>
            {value
              ? `${formatEventDay(value, timeZone)}, ${formatEventTime(value, timeZone)}`
              : 'Choose date and time'}
          </Text>
        </Pressable>
      )}
      {error ? (
        <Text variant="caption" color="danger">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
