import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { useTheme, type ThemeColors, type TypographyVariant } from '@/theme';

type TextColor = Exclude<keyof ThemeColors, 'accent'>;

export interface TextProps extends RNTextProps {
  variant?: TypographyVariant;
  color?: TextColor;
  align?: 'left' | 'center' | 'right';
}

export function Text({
  variant = 'body',
  color = 'text',
  align,
  style,
  maxFontSizeMultiplier = 1.6,
  ...rest
}: TextProps) {
  const theme = useTheme();
  const isHeading =
    variant === 'display' ||
    variant === 'title' ||
    variant === 'heading' ||
    variant === 'subheading';
  return (
    <RNText
      accessibilityRole={isHeading ? 'header' : undefined}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[
        theme.typography[variant],
        { color: theme.colors[color] },
        align ? { textAlign: align } : null,
        style,
      ]}
      {...rest}
    />
  );
}
