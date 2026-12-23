import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

interface CustomIconProps {
  size?: number | undefined;
  color?: string | undefined;
  strokeWidth?: number | undefined;
  style?: StyleProp<ViewStyle>;
  "aria-hidden"?: boolean | undefined;
}

// Lucide exports no path for createLucideIcon, and its root loads every icon.
function LineIcon({
  size = 24,
  color = "currentColor",
  strokeWidth = 2,
  style,
  "aria-hidden": ariaHidden,
  children,
}: CustomIconProps & { children: ReactNode }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden={ariaHidden}
    >
      {children}
    </Svg>
  );
}

export function Request(props: CustomIconProps) {
  return (
    <LineIcon {...props}>
      <Path d="M12 3v11.8c0 1.7-.7 3.3-1.9 4.5L7 22.4 2.6 18l4.2-4.2L9.9 3.7A1.1 1.1 0 0 1 12 4Z" />
      <Path d="M12 3v11.8c0 1.7.7 3.3 1.9 4.5l3.1 3.1 4.4-4.4-4.2-4.2-3.1-10.1A1.1 1.1 0 0 0 12 4Z" />
      <Path d="m4.8 15.8 4.4 4.4M19.2 15.8l-4.4 4.4" />
    </LineIcon>
  );
}

// Lucide's Mail and IdCard crossed out like its PhoneOff; Lucide ships neither.
export function MailOff(props: CustomIconProps) {
  return (
    <LineIcon {...props}>
      <Path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7" />
      <Rect x="2" y="4" width="20" height="16" rx="2" />
      <Path d="M22 2 2 22" />
    </LineIcon>
  );
}

export function IdCardOff(props: CustomIconProps) {
  return (
    <LineIcon {...props}>
      <Path d="M16 10h2M16 14h2" />
      <Path d="M6.17 15a3 3 0 0 1 5.66 0" />
      <Circle cx="9" cy="11" r="2" />
      <Rect x="2" y="5" width="20" height="14" rx="2" />
      <Path d="M22 2 2 22" />
    </LineIcon>
  );
}
