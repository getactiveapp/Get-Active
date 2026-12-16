/**
 * Support contact (Phase 15, Apple guideline 1.2: apps with user-generated content must publish
 * contact information so users can reach the developer).
 *
 * TODO(Jalen): set SUPPORT_EMAIL to the real support address before launch. It is intentionally
 * blank: while it is empty the app shows "Support contact coming soon" instead of an email button.
 * Optionally set SUPPORT_URL to a public support page.
 */
export const SUPPORT_EMAIL = '';
export const SUPPORT_URL = '';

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
