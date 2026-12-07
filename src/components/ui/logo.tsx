import { Image } from 'expo-image';

const logoMark = require('@/assets/images/logo-mark.png') as number;

export interface LogoProps {
  size?: number;
}

/** Official Get Active G + A logo mark (spec §2). Do not redesign or recolor. */
export function Logo({ size = 96 }: LogoProps) {
  return (
    <Image
      source={logoMark}
      style={{ width: size, height: size }}
      contentFit="contain"
      accessibilityLabel="Get Active logo"
      accessible
    />
  );
}
