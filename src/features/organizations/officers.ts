import type { AccountType } from '@/types/database';

/** Label for an organization member: Owner, Advisor (Faculty / Staff officers) or Officer. */
export function officerRoleLabel(role: string, accountType: AccountType | null | undefined) {
  if (role === 'owner') return 'Owner';
  if (accountType === 'faculty' || accountType === 'staff') return 'Advisor';
  return 'Officer';
}
