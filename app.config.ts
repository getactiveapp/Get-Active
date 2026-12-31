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
 * Environment separation (spec §48). Supabase project refs are public identifiers, not secrets;
 * the URL and anon key themselves come from EAS environment variables (production / preview /
 * development environments in eas.json), never from this file. A build that points at the wrong
 * project fails here instead of shipping.
 */
const PROD_SUPABASE_REF = 'lqtbkuqvoiiljmnoixei';
const DEV_SUPABASE_REF = 'vewkyqyamwawyxflxiln';

function assertSupabaseTarget(v: AppVariant, url: string | undefined): void {
  if (!url) return; // unconfigured builds show the in-app "Backend not configured" notice
  const isProd = url.includes(PROD_SUPABASE_REF);
  if (v === 'production' && !isProd) {
    throw new Error(
      'Production builds must use the PRODUCTION Supabase project (EAS env "production").',
    );
  }
  if (v !== 'production' && isProd) {
    throw new Error(
      v +
        ' builds must not use the PRODUCTION Supabase project (expected ' +
        DEV_SUPABASE_REF +
        ').',
    );
  }
}
assertSupabaseTarget(variant, process.env.EXPO_PUBLIC_SUPABASE_URL);

/**
 * iOS keeps the bundle identifier already registered by the original Swift app
 * (legacy-ios/Get Active.xcodeproj) so the App Store record can be reused.
 * Android package names cannot contain hyphens, so Android uses com.getactive.app.
 */
// Confirmed by Jalen on Dec 20, 2026 (t82s670). Store IDs can't change after release.
const IOS_BUNDLE_ID = 'Active.Get.Get-Active';
// Confirmed by Jalen on Dec 20, 2026 (t82s670).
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
  version: '1.0.0', // launch version confirmed by Jalen (t82s670)
  // 'default' leaves rotation unrestricted at the Expo level so iPads, Android tablets, and
  // laptops/browsers can rotate. Phones are kept upright separately: iOS via the per-idiom
  // Info.plist keys below, Android phones via a runtime lock at startup (src/lib/orientation-lock.ts).
  // Setting 'portrait' here would also lock iPads and Android tablets.
  orientation: 'default',
  icon: './assets/images/icon.png',
  scheme: suffix[variant].scheme,
  userInterfaceStyle: 'automatic',
  platforms: ['ios', 'android', 'web'],
  ios: {
    bundleIdentifier: `${IOS_BUNDLE_ID}${suffix[variant].id}`,
    supportsTablet: true,
    // Allow iPad Split View, Slide Over, Stage Manager, and Apple Silicon Mac window resizing.
    requireFullScreen: false,
    // Phones stay upright; iPads (and the app on Apple Silicon Macs) support all four orientations,
    // which iPad multitasking (Split View, Slide Over, Stage Manager) requires.
    infoPlist: {
      UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait'],
      'UISupportedInterfaceOrientations~ipad': [
        'UIInterfaceOrientationPortrait',
        'UIInterfaceOrientationPortraitUpsideDown',
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ],
    },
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
    // Firebase Cloud Messaging config for production Android push notifications (com.getactive.app).
    // Supplied as a file-type EAS environment variable (GOOGLE_SERVICES_JSON) during cloud builds.
    googleServicesFile:
      variant === 'production' ? process.env.GOOGLE_SERVICES_JSON || undefined : undefined,
  },
  web: {
    bundler: 'metro',
    output: 'single',
    favicon: './assets/images/icon.png',
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    'expo-image',
    // iOS uses Apple Maps via react-native-maps ($0, no API key). Passing no Android Google Maps
    // key ensures com.google.android.geo.API_KEY is stripped from AndroidManifest.xml.
    'react-native-maps',
    // Android uses MapLibre Native with free, keyless OpenFreeMap vector tiles.
    '@maplibre/maplibre-react-native',
    // Android uses Google Play Billing via expo-iap (iOS stays on external Stripe checkout).
    'expo-iap',
    [
      'expo-image-picker',
      {
        photosPermission:
          'Get Active uses your photos so you can choose a profile picture or add photos to your listings in The Yard.',
        cameraPermission:
          'Get Active uses the camera so you can take a profile picture or a photo of something you’re listing in The Yard.',
        microphonePermission: false,
      },
    ],
    [
      'expo-location',
      {
        // While-using location powers the I'm Here button. "Always" is an optional
        // upgrade the member turns on in the app: it lets the phone notice arrival at an
        // event they're going to (OS region monitoring) and run the same server check.
        // No continuous tracking: no foreground service, no iOS background-updates mode.
        locationWhenInUsePermission:
          'Get Active uses your location while the app is open to confirm you’re at an event when you tap I’m Here. Your exact location isn’t saved.',
        locationAlwaysAndWhenInUsePermission:
          'Optional: let Get Active check you in when you arrive at an event you’re going to, even if the app is closed. It only watches those venues and your exact location isn’t saved.',
        locationAlwaysPermission:
          'Optional: let Get Active check you in when you arrive at an event you’re going to, even if the app is closed. It only watches those venues and your exact location isn’t saved.',
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: false,
        motionUsagePermission: false,
      },
    ],
    [
      // Push notifications (Phase 12). Android small icon is the monochrome G+A mark, tinted
      // brand red. Pushes only work in builds with an EAS project id (EAS_PROJECT_ID) and the
      // APNs key / FCM credentials uploaded to that project.
      'expo-notifications',
      {
        icon: './assets/images/adaptive-icon-monochrome.png',
        color: '#EC261C',
        defaultChannel: 'default',
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 160,
        resizeMode: 'contain',
        // The native splash follows the phone's setting (the in-app Appearance choice isn't
        // known yet while it shows): white in light mode, brand black in dark mode.
        backgroundColor: '#FFFFFF',
        dark: { backgroundColor: '#0A0A0A' },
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
