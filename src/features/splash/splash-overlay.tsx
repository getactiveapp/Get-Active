import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { claimColdStartSplash } from './cold-start';

// Same image and size as the native splash (app.config.ts: expo-splash-screen, imageWidth 160),
// so the hand-off from the native splash to this overlay is seamless.
const splashLogo = require('@/assets/images/splash-icon.png') as number;
const LOGO = 160;
const BRAND_RED = '#EC261C';

/** Length of the main animation, then the fade into the app. */
export const SPLASH_ANIMATION_MS = 1400;
export const SPLASH_FADE_MS = 300;
export const REDUCED_MOTION_FADE_IN_MS = 250;
export const REDUCED_MOTION_FADE_OUT_MS = 300;

export interface SplashOverlayProps {
  /** Called once the overlay is laid out (or when there is no overlay), so the native splash can go. */
  onShown?: () => void;
}

/**
 * Animated Get Active logo on a cold start. The existing logo asset is drawn unchanged; only its
 * size, rotation and opacity move, plus a red pulse ring and a shine sweep.
 *
 * Plays once per process (see cold-start.ts). The app is already on screen underneath when this
 * shows, because the root layout keeps the native splash up until loading finishes, so there is no
 * artificial wait. With Reduce Motion on, it is a simple short fade instead.
 *
 * Built with React Native's Animated API: Reanimated 4 can't load in this project's Jest setup.
 */
export function SplashOverlay({ onShown }: SplashOverlayProps) {
  const { scheme } = useTheme();
  // Decided once, on the first render of the root layout in this process.
  const [show] = useState(() => claimColdStartSplash());
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const [gone, setGone] = useState(false);

  const [intro] = useState(() => new Animated.Value(0));
  const [shine] = useState(() => new Animated.Value(0));
  const [pulse] = useState(() => new Animated.Value(0));
  const [overlay] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!show || gone) onShown?.();
  }, [show, gone, onShown]);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((on) => alive && setReduceMotion(on))
      .catch(() => alive && setReduceMotion(false));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!show || reduceMotion === null) return;
    const fadeOut = (delay: number) =>
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(overlay, {
          toValue: 0,
          duration: reduceMotion ? REDUCED_MOTION_FADE_OUT_MS : SPLASH_FADE_MS,
          useNativeDriver: true,
        }),
      ]);
    const animation = reduceMotion
      ? Animated.sequence([
          Animated.timing(intro, {
            toValue: 1,
            duration: REDUCED_MOTION_FADE_IN_MS,
            useNativeDriver: true,
          }),
          fadeOut(150),
        ])
      : Animated.parallel([
          Animated.timing(intro, {
            toValue: 1,
            duration: SPLASH_ANIMATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.delay(650),
            Animated.timing(pulse, {
              toValue: 1,
              duration: 700,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
          ]),
          Animated.sequence([
            Animated.delay(750),
            Animated.timing(shine, {
              toValue: 1,
              duration: 600,
              easing: Easing.inOut(Easing.quad),
              useNativeDriver: true,
            }),
          ]),
          fadeOut(SPLASH_ANIMATION_MS),
        ]);
    animation.start(({ finished }) => {
      if (finished) setGone(true);
    });
    return () => animation.stop();
  }, [show, reduceMotion, intro, pulse, shine, overlay]);

  if (!show || gone) return null;
  const background = scheme === 'dark' ? '#0A0A0A' : '#FFFFFF';

  const scale = intro.interpolate({
    inputRange: [0, 0.3, 0.65, 1],
    outputRange: [1, 0.9, 1.08, 1],
  });
  const rotate = intro.interpolate({ inputRange: [0, 1], outputRange: ['-8deg', '0deg'] });

  return (
    <Animated.View
      testID="splash-overlay"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={onShown}
      style={[
        StyleSheet.absoluteFill,
        styles.center,
        { backgroundColor: background, opacity: overlay },
      ]}
    >
      {!reduceMotion ? (
        <Animated.View
          testID="splash-pulse"
          style={[
            styles.ring,
            { borderColor: BRAND_RED },
            {
              opacity: pulse.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.55, 0] }),
              transform: [
                { scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.9] }) },
              ],
            },
          ]}
        />
      ) : null}
      <Animated.View
        style={reduceMotion ? { opacity: intro } : { transform: [{ scale }, { rotate }] }}
      >
        <View style={styles.logoBox}>
          <Image
            source={splashLogo}
            style={styles.logo}
            contentFit="contain"
            accessibilityLabel="Get Active logo"
          />
          {!reduceMotion ? (
            <Animated.View
              testID="splash-shine"
              style={[
                styles.shine,
                {
                  opacity: shine.interpolate({
                    inputRange: [0, 0.05, 0.95, 1],
                    outputRange: [0, 1, 1, 0],
                  }),
                  transform: [
                    {
                      translateX: shine.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-LOGO * 0.9, LOGO * 0.9],
                      }),
                    },
                    { rotate: '20deg' },
                  ],
                },
              ]}
            >
              <LinearGradient
                colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.8)', 'rgba(255,255,255,0)']}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          ) : null}
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', zIndex: 1000, elevation: 1000 },
  // Circular clip so the shine stays on the round logo instead of lighting the square corners.
  logoBox: { width: LOGO, height: LOGO, overflow: 'hidden', borderRadius: LOGO / 2 },
  logo: { width: LOGO, height: LOGO },
  ring: {
    position: 'absolute',
    width: LOGO,
    height: LOGO,
    borderRadius: LOGO / 2,
    borderWidth: 6,
  },
  shine: { position: 'absolute', top: -LOGO * 0.3, height: LOGO * 1.6, width: LOGO * 0.4 },
});
