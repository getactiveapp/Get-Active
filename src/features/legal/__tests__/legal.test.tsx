import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LegalDocumentView, PRIVACY_POLICY, REFUND_POLICY, TERMS_OF_USE } from '@/features/legal';
import { ThemeProvider } from '@/theme';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

describe('legal documents', () => {
  it.each([PRIVACY_POLICY, TERMS_OF_USE, REFUND_POLICY])(
    '$title renders every section with the draft notice',
    async (doc) => {
      await render(
        <SafeAreaProvider initialMetrics={metrics}>
          <ThemeProvider>
            <LegalDocumentView doc={doc} />
          </ThemeProvider>
        </SafeAreaProvider>,
      );
      expect(screen.getByText(doc.title)).toBeTruthy();
      expect(screen.getByText(doc.status)).toBeTruthy();
      for (const s of doc.sections) expect(screen.getByText(s.heading)).toBeTruthy();
    },
  );

  it('privacy policy covers the data flows store review asks about', () => {
    const text = JSON.stringify(PRIVACY_POLICY);
    for (const term of [
      'location',
      'OpenAI',
      'Stripe',
      'push',
      'Download my data',
      'Delete',
      '400 days',
    ]) {
      expect(text).toContain(term);
    }
    // Precise coordinates are never stored; the policy must not claim otherwise.
    expect(text).toContain('never your coordinates');
  });

  it('uses the confirmed legal entity, support email and website, and keeps only the effective date open', () => {
    const all = JSON.stringify([PRIVACY_POLICY, TERMS_OF_USE, REFUND_POLICY]);
    expect(all).not.toContain('[LEGAL ENTITY NAME]');
    expect(all).not.toContain('[CONTACT EMAIL]');
    expect(all).not.toContain('getactiveapp.net');
    expect(all).not.toContain('[Insert');
    expect(all).toContain('Getactive.engage@gmail.com');
    expect(all).toContain('https://getactive-app.merlin.site/delete-account');
    expect(all).toContain('[Effective date — to be set at launch]');
    for (const blank of [
      '[GOVERNING LAW / JURISDICTION]',
      '[Refund policy — to be decided.]',
      '[13/16 — confirm with counsel]',
    ]) {
      expect(all).not.toContain(blank);
    }
  });

  it('reflects Ohio law, the 17+ minimum age and the official refund policy', () => {
    expect(JSON.stringify(TERMS_OF_USE)).toContain('governed by Ohio state law');
    expect(JSON.stringify(TERMS_OF_USE)).toContain('at least 17 years old');
    expect(JSON.stringify(TERMS_OF_USE)).toContain(
      'https://getactive-app.merlin.site/refund-policy',
    );
    expect(JSON.stringify(PRIVACY_POLICY)).toContain('at least 17 years old');
    const headings = REFUND_POLICY.sections.map((s) => s.heading);
    for (let i = 1; i <= 16; i++) {
      expect(headings.some((h) => h.startsWith(i + '. '))).toBe(true);
    }
    const refund = JSON.stringify(REFUND_POLICY);
    expect(refund).toContain('Support Email: Getactive.engage@gmail.com');
    expect(refund).toContain('Where students lives come alive.');
  });
});
