import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Appearance, Text } from 'react-native';

import { AppearanceSetting } from '@/components/appearance-setting';
import { darkColors, lightColors, ThemeProvider, useTheme } from '@/theme';

const mockStore = new Map<string, string>();
const mockFail = { save: false };
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: (k: string) => Promise.resolve(mockStore.get(k) ?? null),
  setItemAsync: (k: string, v: string) =>
    mockFail.save
      ? Promise.reject(new Error('keystore locked'))
      : Promise.resolve(void mockStore.set(k, v)),
  deleteItemAsync: (k: string) => Promise.resolve(void mockStore.delete(k)),
}));

function Probe() {
  const { scheme, preference, colors } = useTheme();
  return <Text testID="probe">{`${scheme}|${preference}|${colors.background}`}</Text>;
}

function app() {
  return (
    <ThemeProvider>
      <Probe />
      <AppearanceSetting />
    </ThemeProvider>
  );
}

beforeEach(() => {
  mockStore.clear();
  mockFail.save = false;
  jest.restoreAllMocks();
});

describe('Appearance setting', () => {
  it('follows the phone by default', async () => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
    render(app());
    await waitFor(() => expect(screen.getByTestId('probe')).toBeTruthy());
    expect(screen.getByTestId('probe').props.children).toBe(
      `light|system|${lightColors.background}`,
    );
    expect(screen.getByRole('radio', { name: 'System' }).props.accessibilityState.selected).toBe(
      true,
    );
  });

  it('switches to Dark, saves it on the phone and tells native pieces', async () => {
    const setNative = jest.spyOn(Appearance, 'setColorScheme');
    render(app());
    await waitFor(() => expect(screen.getByTestId('probe')).toBeTruthy());
    fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
    await waitFor(() =>
      expect(screen.getByTestId('probe').props.children).toBe(`dark|dark|${darkColors.background}`),
    );
    expect(mockStore.get('getactive.theme.preference')).toBe('dark');
    expect(setNative).toHaveBeenLastCalledWith('dark');
  });

  it('switches to Light and back to System (clearing the saved value)', async () => {
    const setNative = jest.spyOn(Appearance, 'setColorScheme');
    render(app());
    await waitFor(() => expect(screen.getByTestId('probe')).toBeTruthy());
    fireEvent.press(screen.getByRole('radio', { name: 'Light' }));
    await waitFor(() =>
      expect(screen.getByTestId('probe').props.children).toContain(`light|light|`),
    );
    expect(mockStore.get('getactive.theme.preference')).toBe('light');
    fireEvent.press(screen.getByRole('radio', { name: 'System' }));
    await waitFor(() => expect(mockStore.size).toBe(0));
    expect(setNative).toHaveBeenLastCalledWith('unspecified');
  });

  it('restores the saved choice when the app starts', async () => {
    mockStore.set('getactive.theme.preference', 'light');
    render(app());
    await waitFor(() =>
      expect(screen.getByTestId('probe').props.children).toBe(
        `light|light|${lightColors.background}`,
      ),
    );
  });

  it('says so when the choice cannot be saved, and still applies it', async () => {
    mockFail.save = true;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    render(app());
    await waitFor(() => expect(screen.getByTestId('probe')).toBeTruthy());
    fireEvent.press(screen.getByRole('radio', { name: 'Light' }));
    await waitFor(() => expect(screen.getByText(/couldn’t save your choice/)).toBeTruthy());
    expect(screen.getByTestId('probe').props.children).toContain('light|light|');
  });
});
