import { describe, expect, it } from '@jest/globals';

import { SUPPORT_EMAIL, supportEmail, supportUrl } from '@/config/support';

describe('support contact config', () => {
  it('uses the support address and page Jalen confirmed (t102u)', () => {
    expect(SUPPORT_EMAIL).toBe('Getactive.engage@gmail.com');
    expect(supportEmail()).toBe('Getactive.engage@gmail.com');
    expect(supportUrl()).toBe('https://getactive-app.merlin.site/support');
  });

  it('treats a blank address as not set', () => {
    expect(supportEmail('')).toBeNull();
  });

  it('treats blanks and placeholders as not set', () => {
    expect(supportEmail('   ')).toBeNull();
    expect(supportEmail('[CONTACT EMAIL]')).toBeNull();
    expect(supportEmail('not-an-email')).toBeNull();
  });

  it('accepts a real address and https support pages only', () => {
    expect(supportEmail(' help@example.org ')).toBe('help@example.org');
    expect(supportUrl('https://example.org/support')).toBe('https://example.org/support');
    expect(supportUrl('http://example.org')).toBeNull();
    expect(supportUrl('')).toBeNull();
  });
});
