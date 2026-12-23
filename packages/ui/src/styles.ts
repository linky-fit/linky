import { isWeb } from "tamagui";
import type { ColorTokens } from "tamagui";
import type { IconName } from "./icons";
import type { TextVariant, Tone } from "./tokens";
import { border, space, typography } from "./tokens";

/** Keyboard focus: a ring set off from the control, so it never reads as the control's own edge. */
export const focusRing = {
  outlineColor: "$accent",
  outlineWidth: border.focus,
  outlineStyle: "solid",
  outlineOffset: border.emphasis,
} as const;

/** The focus ring for a control that fills a frame clipping it, e.g. a list row or a tab at the screen's edge. */
export const focusRingInset = {
  ...focusRing,
  outlineOffset: -border.focus,
} as const;

/** A browser tooltip; native has no hover, so it gets nothing. */
export const tooltipProps = (tooltip: string | undefined) =>
  isWeb && tooltip !== undefined ? { title: tooltip } : {};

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

/** Places a small action inside a field: `inset` from its end (and bottom when multiline), with text padding that keeps the field's text clear of an action `width` wide. */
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
  // Tamagui paints `::selection` with `--t_selectionColor`, which only this prop sets; unset, the selection is invisible.
  selectionColor: "$selectionColor",
  fontFamily: "$body",
  ...textVariant("body"),
  // A field shows focus by its fill, with the caret; a ring, the browser's included, would outline a filled box.
  focusStyle: { backgroundColor: "$accentSoft", outlineStyle: "none" },
  focusVisibleStyle: { outlineStyle: "none" },
} as const;
