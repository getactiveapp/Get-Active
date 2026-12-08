/** Starter questions, from the HYPE MAN capabilities list (spec §28). */
export interface Starter {
  icon:
    | 'moon-outline'
    | 'calendar-outline'
    | 'flame-outline'
    | 'partly-sunny-outline'
    | 'people-outline'
    | 'map-outline'
    | 'compass-outline';
  question: string;
  nextDoor?: boolean;
}

export const STARTERS: readonly Starter[] = [
  { icon: 'moon-outline', question: 'What’s happening on campus tonight?' },
  { icon: 'calendar-outline', question: 'What events are happening this weekend?' },
  { icon: 'flame-outline', question: 'What’s popular right now? Should I arrive early?' },
  { icon: 'partly-sunny-outline', question: 'What’s the weather like today?' },
  { icon: 'people-outline', question: 'What organizations are active?' },
  {
    icon: 'map-outline',
    question: 'What’s happening around campus at nearby schools?',
    nextDoor: true,
  },
];

export function startersFor(canUseNextDoor: boolean): Starter[] {
  return STARTERS.filter((s) => !s.nextDoor || canUseNextDoor);
}
