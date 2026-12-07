/** Development roadmap (spec §58). Used for honest "coming in Phase N" placeholders. */
export const PHASES = {
  1: 'Project Foundation',
  2: 'Authentication & Accounts',
  3: 'Home & Core Navigation',
  4: 'Events',
  5: 'Attendance',
  6: 'Organizations / Active Members',
  7: 'Social',
  8: 'HYPE MAN',
  9: 'The Yard',
  10: 'Faculty / Staff / University Admin',
  11: 'Alumni / Active Alum',
  12: 'Notifications & Engagement',
  13: 'Security / Privacy / Safety',
  14: 'Full Testing & Optimization',
  15: 'Production & Store Launch',
} as const;

export type PhaseNumber = keyof typeof PHASES;

export function phaseLabel(phase: PhaseNumber): string {
  return `Phase ${phase}: ${PHASES[phase]}`;
}
