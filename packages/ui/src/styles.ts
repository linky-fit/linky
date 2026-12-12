import { createContext, type ReactNode } from "react";
import { Platform } from "react-native";
import { isWeb, type ColorTokens } from "tamagui";
import * as iconSet from "./icon-set";
import {
  border,
  size,
  space,
  typography,
  type ColorMode,
  type TextVariant,
  type Tone,
} from "./tokens";

export const icons = { ...iconSet };
export type IconName = keyof typeof icons;

export type BaseThemeName = ColorMode | "dark_fazole";
export const BaseThemeContext = createContext<BaseThemeName>("dark");
export const GroupedSectionContext = createContext(false);

export const nearbyRowGap = space.xs;
export const nearbyRowCapacity = (width: number): number =>
  Math.max(1, Math.floor((width + nearbyRowGap) / (size.row + nearbyRowGap)));

export const focusRing = {
  outlineColor: "$outlineColor",
  outlineWidth: border.focus,
  outlineStyle: "solid",
  outlineOffset: border.emphasis,
} as const;

export const tooltipProps = (tooltip: string | undefined) =>
  isWeb && tooltip !== undefined ? { title: tooltip } : {};

export const keepInputFocus = (event: { preventDefault: () => void }) => {
  event.preventDefault();
};

export const busyControlLabel = (text: ReactNode): { "aria-label"?: string } =>
  Platform.OS !== "web" &&
  (typeof text === "string" || typeof text === "number")
    ? { "aria-label": String(text) }
    : {};

export const textVariant = (variant: TextVariant) =>
  ({
    fontSize: `$${variant}`,
    lineHeight: `$${variant}`,
    fontWeight: `$${typography.weight[variant]}`,
  }) as const;

export const toneColors: Record<
  Tone,
  { background: ColorTokens; color: ColorTokens; solid: ColorTokens }
> = {
  neutral: {
    background: "$neutralSoft",
    color: "$colorSubtle",
    solid: "$neutral",
  },
  accent: { background: "$accentSoft", color: "$accentText", solid: "$accent" },
  warning: {
    background: "$warningSoft",
    color: "$warningText",
    solid: "$warning",
  },
  danger: { background: "$dangerSoft", color: "$dangerText", solid: "$danger" },
  info: { background: "$infoSoft", color: "$infoText", solid: "$info" },
};

export const toneIcons: Record<Tone, IconName> = {
  neutral: "Info",
  accent: "Check",
  warning: "TriangleAlert",
  danger: "CircleAlert",
  info: "Info",
};

export const fieldTrailing = {
  inset: space.md,
  textPadding: (width: number) => width + 2 * space.md,
};

export const fieldStyle = {
  minHeight: "$control",
  paddingHorizontal: "$md",
  paddingVertical: "$md",
  borderRadius: "$control",
  backgroundColor: "$neutralSoft",
  color: "$color",
  placeholderTextColor: "$placeholderColor",
  selectionColor: "$selectionColor",
  fontFamily: "$body",
  ...textVariant("body"),
  focusStyle: { backgroundColor: "$accentSoft", outlineStyle: "none" },
  focusVisibleStyle: { outlineStyle: "none" },
} as const;
