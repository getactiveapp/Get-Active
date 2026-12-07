import { supabase } from '@/lib/supabase';

/** Early reminder choices, in minutes before an event starts (migration 1500). */
export const REMINDER_CHOICES = [
  { minutes: 1440, label: '1 day before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 15, label: '15 minutes before' },
] as const;

export type ReminderMinutes = (typeof REMINDER_CHOICES)[number]['minutes'];

/** What a member gets until they choose: 1 hour before. */
export const DEFAULT_REMINDER_MINUTES: readonly ReminderMinutes[] = [60];

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

function isChoice(n: number): n is ReminderMinutes {
  return REMINDER_CHOICES.some((c) => c.minutes === n);
}

/** Sorted longest first, no repeats, only offered choices. */
export function normalizeReminderTimes(minutes: readonly number[]): ReminderMinutes[] {
  return [...new Set(minutes)].filter(isChoice).sort((a, b) => b - a);
}

/** Your early reminder times (the default when you haven't chosen). */
export async function loadReminderTimes(): Promise<ReminderMinutes[]> {
  const { data, error } = await client()
    .from('event_reminder_preferences')
    .select('minutes_before')
    .maybeSingle();
  if (error) throw error;
  return normalizeReminderTimes(data ? data.minutes_before : DEFAULT_REMINDER_MINUTES);
}

export async function saveReminderTimes(
  userId: string,
  minutes: readonly ReminderMinutes[],
): Promise<void> {
  const { error } = await client()
    .from('event_reminder_preferences')
    .upsert({ user_id: userId, minutes_before: normalizeReminderTimes(minutes) });
  if (error) throw error;
}

function shortLabel(m: ReminderMinutes): string {
  return m === 1440 ? '1 day' : m === 60 ? '1 hour' : '15 minutes';
}

/** e.g. "1 day and 1 hour before it starts, and when it starts". */
export function describeReminders(minutes: readonly ReminderMinutes[]): string {
  const sorted = normalizeReminderTimes(minutes);
  if (sorted.length === 0) return 'when it starts';
  const parts = sorted.map(shortLabel);
  const list =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${list} before it starts, and when it starts`;
}
