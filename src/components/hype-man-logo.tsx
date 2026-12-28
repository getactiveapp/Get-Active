import { Image } from 'expo-image';
import { View } from 'react-native';

const hypeManLogo = require('@/assets/images/hype-man-logo.png') as number;

/**
 * Official HYPE MAN lightning-bolt logo, shown as a round badge. The artwork is the original
 * image, only cropped to a square around the bolt; it is never redrawn or recolored.
 */
export function HypeManLogo({ size = 36 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: 'hidden',
        backgroundColor: '#141414',
      }}
    >
      <Image
        source={hypeManLogo}
        style={{ width: size, height: size }}
        contentFit="cover"
        accessibilityLabel="HYPE MAN logo"
        accessible
      />
    </View>
  );
}
