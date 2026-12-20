/**
 * Support contact (Phase 15, Apple guideline 1.2: apps with user-generated content must publish
 * contact information so users can reach the developer).
 *
 * Support email and website confirmed by Jalen on Dec 20, 2026 (t100u, t102u), replacing the old
 * domain. If SUPPORT_EMAIL is ever blank, the app shows
 * "Support contact coming soon" instead of an email button.
 */
export const SUPPORT_EMAIL = 'Getactive.engage@gmail.com';
export const SUPPORT_URL = 'https://getactive-app.merlin.site/support';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The configured support email, or null when it is blank or still a placeholder. */
export function supportEmail(value: string = SUPPORT_EMAIL): string | null {
  const v = value.trim();
  return EMAIL.test(v) && !v.includes('[') ? v : null;
}

export function supportUrl(value: string = SUPPORT_URL): string | null {
  const v = value.trim();
  return /^https:\/\/[^\s]+$/.test(v) ? v : null;
}
