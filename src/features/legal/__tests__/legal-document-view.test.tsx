import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/theme';

import { PRIVACY_POLICY } from '../content';
import { LegalDocumentView } from '../legal-document-view';

const mockCanGoBack = jest.fn<() => boolean>();
const mockBack = jest.fn();
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  router: {
    canGoBack: () => mockCanGoBack(),
    back: () => mockBack(),
    replace: (href: string) => mockReplace(href),
  },
}));

const initialMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('LegalDocumentView', () => {
  it('navigates back via Done button when navigation history exists', async () => {
    mockCanGoBack.mockReturnValue(true);

    await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <ThemeProvider scheme="light">
          <LegalDocumentView doc={PRIVACY_POLICY} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    fireEvent.press(screen.getByText('Done'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('falls back to replacing with root when navigation stack is empty', async () => {
    mockCanGoBack.mockReturnValue(false);

    await render(
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <ThemeProvider scheme="light">
          <LegalDocumentView doc={PRIVACY_POLICY} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );

    fireEvent.press(screen.getByText('Done'));
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith('/');
  });
});
