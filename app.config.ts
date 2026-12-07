import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Get Active app configuration.
 *
 * One codebase, three build variants selected by APP_VARIANT:
 *   - development: dev client, talks to the development Supabase project
 *   - preview:     internal testing builds (TestFlight / Play internal track)
 *   - production:  store builds for real users
 *
 * Each variant gets its own bundle identifier / package name so all three can be
 * installed side by side and so development builds can never touch production data.
 * Secrets are never stored here; public client values come from EXPO_PUBLIC_* env vars.
 */

type AppVariant = 'development' | 'preview' | 'production';

const VARIANTS: readonly AppVariant[] = ['development', 'preview', 'production'];

function resolveVariant(value: string | undefined): AppVariant {
  if (value === undefined || value === '') return 'development';
  if ((VARIANTS as readonly string[]).includes(value)) return value as AppVariant;
  throw new Error(`Invalid APP_VARIANT "${value}". Expected one of: ${VARIANTS.join(', ')}.`);
}

const variant = resolveVariant(process.env.APP_VARIANT);

/**
 * iOS keeps the bundle identifier already registered by the original Swift app
 * (legacy-ios/Get Active.xcodeproj) so the App Store record can be reused.
 * Android package names cannot contain hyphens, so Android uses com.getactive.app.
 */
const IOS_BUNDLE_ID = 'Active.Get.Get-Active';
const ANDROID_PACKAGE = 'com.getactive.app';

const suffix: Record<AppVariant, { name: string; id: string; scheme: string }> = {
  development: { name: ' (Dev)', id: '.dev', scheme: 'getactive-dev' },
  preview: { name: ' (Preview)', id: '.preview', scheme: 'getactive-preview' },
  production: { name: '', id: '', scheme: 'getactive' },
};

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: `Get Active${suffix[variant].name}`,
  slug: 'get-active',
  owner: process.env.EXPO_OWNER || undefined,
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: suffix[variant].scheme,
  userInterfaceStyle: 'automatic',
  platforms: ['ios', 'android'],
  ios: {
    bundleIdentifier: `${IOS_BUNDLE_ID}${suffix[variant].id}`,
    supportsTablet: false,
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: `${ANDROID_PACKAGE}${suffix[variant].id}`,
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      monochromeImage: './assets/images/adaptive-icon-monochrome.png',
      backgroundColor: '#0A0A0A',
    },
    // Back-up of app data is disabled so auth tokens are never copied off device.
    allowBackup: false,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    'expo-image',
    [
      'expo-image-picker',
      {
        photosPermission: 'Get Active uses your photos so you can choose a profile picture.',
        cameraPermission: 'Get Active uses the camera so you can take a profile picture.',
        microphonePermission: false,
      },
    ],
    [
      'expo-location',
      {
        // Foreground only: location is read when you open an event you're going to
        // and tap I'm Here. No background tracking.
        locationWhenInUsePermission:
          'Get Active uses your location while the app is open to confirm you’re at an event when you tap I’m Here. Your exact location isn’t saved.',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
        motionUsagePermission: false,
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 160,
        resizeMode: 'contain',
        backgroundColor: '#0A0A0A',
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    appVariant: variant,
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
});
