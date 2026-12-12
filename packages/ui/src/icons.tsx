import { memo } from "react";
import { View, getVariableValue, useTheme, type ColorTokens } from "tamagui";
import { icons, tooltipProps, type IconName } from "./styles";
import { iconStroke, size } from "./tokens";

export type { IconName };

const iconSizes = {
  sm: size.iconSm,
  md: size.icon,
  lg: size.iconLg,
  xl: size.iconXl,
};
const ICON_STYLE = { flexShrink: 0 } as const;

export type IconSize = keyof typeof iconSizes;

export interface IconProps {
  name: IconName;
  size?: IconSize | undefined;
  color?: ColorTokens | undefined;
  tooltip?: string | undefined;
}

export const Icon = memo(function Icon({
  name,
  size = "md",
  color = "$color",
  tooltip,
}: IconProps) {
  const Component = icons[name];
  const themed = useTheme()[color.slice(1)];
  const glyph = (
    <Component
      size={iconSizes[size]}
      color={themed ? getVariableValue(themed) : color}
      strokeWidth={iconStroke}
      style={ICON_STYLE}
      aria-hidden
    />
  );
  return tooltip === undefined ? (
    glyph
  ) : (
    <View
      role="img"
      aria-label={tooltip}
      flexShrink={0}
      {...tooltipProps(tooltip)}
    >
      {glyph}
    </View>
  );
});
