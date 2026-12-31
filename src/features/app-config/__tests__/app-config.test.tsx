import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GateScreen } from '@/features/app-config/gate-screen';
import {
  decideGate,
  isGateExemptPath,
  parseAppConfig,
  parseCachedConfig,
  type AppConfig,
} from '@/features/app-config/logic';
import { compareVersions, isBelowMinimum } from '@/features/app-config/version';
import { ThemeProvider } from '@/theme';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => false },
  usePathname: () => '/',
}));

jest.mock('@/features/auth', () => ({
  useSession: () => ({ status: 'signed_in', session: { user: { id: 'u1' } }, signOut: jest.fn() }),
  authErrorMessage: (e: unknown) => String(e),
  deleteMyAccount: jest.fn(),
}));

const mockConfig: { current: AppConfig | null } = { current: null };
jest.mock('@/features/app-config/app-config-provider', () => ({
  useAppConfig: () => ({ decision: 'none', config: mockConfig.current, refresh: jest.fn() }),
}));

const base: AppConfig = {
  app_locked: false,
  gate_title: null,
  gate_message: null,
  update_title: null,
  update_message: null,
  min_ios_version: null,
  min_ios_build: null,
  min_android_version: null,
  min_android_build: null,
  ios_update_url: null,
  android_update_url: null,
  is_owner: false,
};

describe('version compare', () => {
  it('compares dotted versions numerically', () => {
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1);
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('abc', '1.0.0')).toBeNull();
  });

  it('flags builds below the minimum build', () => {
    expect(
      isBelowMinimum({
        currentVersion: '1.0.0',
        currentBuild: '15',
        minVersion: null,
        minBuild: 16,
      }),
    ).toBe(true);
    expect(
      isBelowMinimum({
        currentVersion: '1.0.0',
        currentBuild: '16',
        minVersion: null,
        minBuild: 16,
      }),
    ).toBe(false);
  });

  it('flags versions below the minimum version', () => {
    expect(
      isBelowMinimum({
        currentVersion: '1.0.0',
        currentBuild: '99',
        minVersion: '1.1.0',
        minBuild: null,
      }),
    ).toBe(true);
    expect(
      isBelowMinimum({
        currentVersion: '1.2.0',
        currentBuild: '1',
        minVersion: '1.1.0',
        minBuild: 50,
      }),
    ).toBe(false);
  });

  it('does not force an update when no minimum is set or the install cannot be read', () => {
    expect(
      isBelowMinimum({
        currentVersion: '1.0.0',
        currentBuild: '1',
        minVersion: null,
        minBuild: null,
      }),
    ).toBe(false);
    expect(
      isBelowMinimum({
        currentVersion: null,
        currentBuild: null,
        minVersion: '2.0.0',
        minBuild: 20,
      }),
    ).toBe(false);
  });
});

describe('gate decision', () => {
  const phone = { platform: 'ios', currentVersion: '1.0.0', currentBuild: '15' };

  it('lets the user in when no config was ever loaded (offline first launch)', () => {
    expect(decideGate({ config: null, isOwner: false, ...phone })).toBe('none');
  });

  it('uses the last known config, including app_locked seen earlier', () => {
    const cached = parseCachedConfig(JSON.stringify({ ...base, app_locked: true }));
    expect(cached?.app_locked).toBe(true);
    expect(decideGate({ config: cached, isOwner: false, ...phone })).toBe('app_locked');
  });

  it('ignores a corrupt cache instead of blocking', () => {
    expect(parseCachedConfig('{nope')).toBeNull();
    expect(parseCachedConfig(null)).toBeNull();
    expect(parseAppConfig({ app_locked: 'yes' })).toBeNull();
  });

  it('lets owners bypass both gates', () => {
    expect(decideGate({ config: { ...base, app_locked: true }, isOwner: true, ...phone })).toBe(
      'none',
    );
    expect(decideGate({ config: { ...base, min_ios_build: 20 }, isOwner: true, ...phone })).toBe(
      'none',
    );
    expect(
      decideGate({
        config: { ...base, app_locked: true, is_owner: true },
        isOwner: false,
        ...phone,
      }),
    ).toBe('none');
  });

  it('shows the update screen only on the platform below its minimum', () => {
    expect(decideGate({ config: { ...base, min_ios_build: 16 }, isOwner: false, ...phone })).toBe(
      'update_required',
    );
    expect(
      decideGate({
        config: { ...base, min_ios_build: 16 },
        isOwner: false,
        platform: 'android',
        currentVersion: '1.0.0',
        currentBuild: '3',
      }),
    ).toBe('none');
    expect(
      decideGate({
        config: { ...base, min_ios_build: 16 },
        isOwner: false,
        platform: 'web',
        currentVersion: '1.0.0',
        currentBuild: null,
      }),
    ).toBe('none');
  });

  it('beta ended takes priority over an update', () => {
    expect(
      decideGate({
        config: { ...base, app_locked: true, min_ios_build: 16 },
        isOwner: false,
        ...phone,
      }),
    ).toBe('app_locked');
  });

  it('keeps legal, support, privacy and password screens reachable', () => {
    for (const p of [
      '/legal/privacy',
      '/legal/terms',
      '/legal/refund-policy',
      '/help-support',
      '/privacy-safety',
    ]) {
      expect(isGateExemptPath(p)).toBe(true);
    }
    expect(isGateExemptPath('/')).toBe(false);
    expect(isGateExemptPath('/events/123')).toBe(false);
  });
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

function renderGate(kind: 'app_locked' | 'update_required') {
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <GateScreen kind={kind} />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('gate screens', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConfig.current = null;
  });

  it('shows the app-locked screen with support, legal, export and deletion', async () => {
    await renderGate('app_locked');
    expect(screen.getByText("Beta's over, see you at the July launch")).toBeTruthy();
    expect(screen.getByText('Help & support')).toBeTruthy();
    expect(screen.getByText('Privacy Policy')).toBeTruthy();
    expect(screen.getByText('Terms of Use')).toBeTruthy();
    expect(screen.getByText('Privacy & safety (download my data)')).toBeTruthy();
    expect(screen.getByText('Delete account')).toBeTruthy();
  });

  it('shows the title and message owners set in app_config', async () => {
    mockConfig.current = {
      ...base,
      app_locked: true,
      gate_title: 'Down for maintenance',
      gate_message: 'We will be back this afternoon.',
    };
    await renderGate('app_locked');
    expect(screen.getByText('Down for maintenance')).toBeTruthy();
    expect(screen.getByText('We will be back this afternoon.')).toBeTruthy();
    expect(screen.queryByText("Beta's over, see you at the July launch")).toBeNull();
  });

  it('shows the update title and message owners set in app_config', async () => {
    mockConfig.current = {
      ...base,
      update_title: 'Critical update',
      update_message: 'Please update to fix a security issue.',
    };
    await renderGate('update_required');
    expect(screen.getByText('Critical update')).toBeTruthy();
    expect(screen.getByText('Please update to fix a security issue.')).toBeTruthy();
  });

  it('shows the update screen with support and legal links', async () => {
    await renderGate('update_required');
    expect(screen.getByText('Please update Get Active')).toBeTruthy();
    expect(screen.getByText('Help & support')).toBeTruthy();
    expect(screen.getByText('Privacy Policy')).toBeTruthy();
    expect(screen.getByText('Delete account')).toBeTruthy();
  });
});
