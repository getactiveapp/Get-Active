import { Linking } from 'react-native';

import { Text, type TextProps } from '@/components/ui';
import { logger } from '@/lib/logger';
import { splitLinks } from '@/lib/links';
import { useTheme } from '@/theme';

export interface LinkedTextProps extends Omit<TextProps, 'children'> {
  children: string;
  /** Called when a link can't be opened on this phone. */
  onOpenError?: (url: string) => void;
}

/** Text with tappable web links (opened in the phone's browser). */
export function LinkedText({ children, onOpenError, ...rest }: LinkedTextProps) {
  const { colors } = useTheme();
  return (
    <Text {...rest}>
      {splitLinks(children).map((segment, i) =>
        segment.url ? (
          <Text
            key={i}
            accessibilityRole="link"
            accessibilityHint="Opens in your browser"
            style={{ color: colors.primary, textDecorationLine: 'underline' }}
            onPress={() => {
              const url = segment.url ?? '';
              void Linking.openURL(url).catch((e: unknown) => {
                logger.warn('Opening a link failed', e);
                onOpenError?.(url);
              });
            }}
          >
            {segment.text}
          </Text>
        ) : (
          segment.text
        ),
      )}
    </Text>
  );
}
