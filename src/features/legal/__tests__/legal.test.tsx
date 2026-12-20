import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LegalDocumentView, PRIVACY_POLICY, TERMS_OF_USE } from '@/features/legal';
import { ThemeProvider } from '@/theme';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

describe('legal documents', () => {
  it.each([PRIVACY_POLICY, TERMS_OF_USE])(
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

  it('uses the confirmed legal entity, support email and website, and keeps the open blanks', () => {
    const all = JSON.stringify([PRIVACY_POLICY, TERMS_OF_USE]);
    expect(all).not.toContain('[LEGAL ENTITY NAME]');
    expect(all).not.toContain('[CONTACT EMAIL]');
    expect(all).toContain('support@getactiveapp.net');
    expect(all).toContain('https://getactiveapp.net/delete-account');
    for (const blank of [
      '[GOVERNING LAW / JURISDICTION]',
      '[Effective date — to be set at launch]',
      '[Refund policy — to be decided.]',
      '[13/16 — confirm with counsel]',
    ]) {
      expect(all).toContain(blank);
    }
  });
});
