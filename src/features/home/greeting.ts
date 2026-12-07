/** Hour (0-23) at the university, so greetings match campus time, not the phone's. */
export function hourIn(timeZone: string, at: Date): number {
  try {
    const hour = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone })
      .formatToParts(at)
      .find((p) => p.type === 'hour')?.value;
    const n = Number(hour);
    return Number.isFinite(n) ? n % 24 : at.getHours();
  } catch {
    // Unknown time zone id: fall back to the device clock.
    return at.getHours();
  }
}

export function greeting(name: string, timeZone: string, at: Date = new Date()): string {
  const hour = hourIn(timeZone, at);
  const part =
    hour < 5
      ? 'Up late'
      : hour < 12
        ? 'Good morning'
        : hour < 17
          ? 'Good afternoon'
          : 'Good evening';
  const first = name.trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}
