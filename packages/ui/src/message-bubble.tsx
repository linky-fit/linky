import { createContext, use } from "react";
import type { ReactNode } from "react";
import { Linking, Platform, StyleSheet, Text, View } from "react-native";
import type { TextStyle } from "react-native";
import { Theme } from "tamagui";
import { nativeBodyFaces } from "./config";
import { icons } from "./icon-set";
import { groupedCorners } from "./message-bubble-props";
import type {
  MessageBubbleProps,
  MessageGroupPosition,
} from "./message-bubble-props";
import { MessageGestures } from "./message-gestures";
import { BaseThemeContext } from "./theme-name";
import type { BaseThemeName } from "./theme-name";
import type { TextVariant, ThemeColors } from "./tokens";
import {
  fontWeight,
  iconStroke,
  opacity,
  size,
  space,
  themes,
  typography,
} from "./tokens";

type Direction = MessageBubbleProps["direction"];

const messagePalette = (colors: ThemeColors, fill: string) => ({
  fill: { backgroundColor: fill },
  text: { color: colors.color },
  muted: { color: colors.colorMuted },
  warning: { color: colors.warningText },
  link: { color: colors.infoText },
  mutedColor: colors.colorMuted,
});

type MessagePalette = ReturnType<typeof messagePalette>;

// The Tamagui themes resolved once: an incoming bubble wears the base theme's `$bubble`, an outgoing one its `outgoing` sub-theme's `$background`.
const themePalettes = (
  name: BaseThemeName,
): Record<Direction, MessagePalette> => {
  const outgoing = themes[`${name}_outgoing`];
  return {
    incoming: messagePalette(themes[name], themes[name].bubble),
    outgoing: messagePalette(outgoing, outgoing.background),
  };
};

const messagePalettes: Record<
  BaseThemeName,
  Record<Direction, MessagePalette>
> = {
  light: themePalettes("light"),
  dark: themePalettes("dark"),
  dark_fazole: themePalettes("dark_fazole"),
};

const MessagePaletteContext = createContext<MessagePalette | null>(null);

// Tamagui's `Text` variant on native: the weight picks the Manrope family, and font scaling stays React Native's default.
const nativeTextStyle = (variant: TextVariant): TextStyle => ({
  fontFamily: nativeBodyFaces[fontWeight[typography.weight[variant]]],
  fontSize: typography.size[variant],
  lineHeight: typography.lineHeight[variant],
  textAlign: "left",
});

const text = StyleSheet.create({
  body: nativeTextStyle("body"),
  caption: nativeTextStyle("caption"),
  link: { textDecorationLine: "underline" },
  // Android ignores Color.TRANSPARENT (0x00000000) on nested text spans and falls back to the parent color; 1/255 alpha applies invisibly on every surface.
  reserve: {
    color: Platform.OS === "android" ? "rgba(0,0,0,0.004)" : "transparent",
  },
});

/** Invisible inline width matching a bubble's timestamp (and optional seen icon), so an overlaid time never clips or collides with the last line of text. */
export function MessageTimeReserve({
  label,
  withIcon = false,
}: {
  label?: string | undefined;
  withIcon?: boolean | undefined;
}) {
  if (!label && !withIcon) return null;
  // Render the exact label invisibly so the reserved width matches every locale and Dynamic Type scale; non-breaking spaces keep it together as one unbreakable unit after a single breakable lead space.
  const exactLabel = (label ?? "").replace(/ /g, "\u00A0");
  const iconSpace = withIcon ? "\u00A0\u2003\u00A0\u2060" : "";
  return (
    <Text
      selectable={false}
      aria-hidden
      importantForAccessibility="no"
      style={[text.caption, text.reserve]}
    >
      {` \u00A0\u00A0${exactLabel}${iconSpace}`}
    </Text>
  );
}

/** A link inside a message's text, in the bubble's link color. */
export function MessageLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  const palette =
    use(MessagePaletteContext) ??
    messagePalettes[use(BaseThemeContext)].incoming;
  return (
    <Text
      role="link"
      suppressHighlighting
      onPress={() => void Linking.openURL(href)}
      style={[text.body, text.link, palette.link]}
    >
      {children}
    </Text>
  );
}

const CheckCheck = icons.CheckCheck;

const renderTime = (
  time: ReactNode,
  tone: MessageBubbleProps["timeTone"],
  seenLabel: string | undefined,
  palette: MessagePalette,
) => {
  const label =
    typeof time === "string" ? (
      time ? (
        <Text
          style={[
            text.caption,
            tone === "warning" ? palette.warning : palette.muted,
          ]}
        >
          {time}
        </Text>
      ) : null
    ) : (
      time
    );
  if (seenLabel === undefined) return label;
  return (
    <View style={styles.timeWithSeen}>
      {label}
      <View role="img" aria-label={seenLabel}>
        <CheckCheck
          size={size.iconSm}
          color={palette.mutedColor}
          strokeWidth={iconStroke}
          style={styles.icon}
          aria-hidden
        />
      </View>
    </View>
  );
};

const bubbleFrame = (content: ReactNode) => (
  <View style={styles.bubbleFrame}>{content}</View>
);

/**
 * On native the bubble is plain React Native views styled from tables resolved once per theme. Content other than
 * string or `plain` children in an outgoing bubble still gets the Tamagui `outgoing` theme, and the gesture layer
 * mounts only for a bubble that can be long-pressed or swiped.
 */
export function MessageBubble({
  direction,
  children,
  time,
  timeTone = "muted",
  seenLabel,
  pending = false,
  timeBelow = false,
  timeOverlay = false,
  plain = false,
  textLabel,
  groupPosition = "single",
  footer,
  accessory,
  onLongPress,
  liftKey,
  onSwipeReply,
  onSwipeArm,
  testID,
  ...props
}: MessageBubbleProps) {
  const outgoing = direction === "outgoing";
  const palette = messagePalettes[use(BaseThemeContext)][direction];
  const hasTime = Boolean(time) || seenLabel !== undefined;
  const stringChildren = typeof children === "string";
  const reservedTime =
    hasTime &&
    !timeBelow &&
    typeof time === "string" &&
    (plain || (!timeOverlay && stringChildren))
      ? time
      : undefined;
  const overlaid =
    hasTime && !timeBelow && (timeOverlay || reservedTime !== undefined);
  const content =
    plain || stringChildren ? (
      <Text
        selectable
        style={[text.body, palette.text]}
        aria-label={
          reservedTime === undefined
            ? undefined
            : (textLabel ?? (stringChildren ? children : undefined))
        }
      >
        {children}
        {reservedTime === undefined ? null : (
          <MessageTimeReserve
            label={reservedTime}
            withIcon={seenLabel !== undefined}
          />
        )}
      </Text>
    ) : (
      children
    );
  const timeNode = hasTime
    ? renderTime(time, timeTone, seenLabel, palette)
    : null;
  const surfaceStyle = [
    styles.surface,
    cornerStyles[direction][groupPosition],
    palette.fill,
    pending && styles.pending,
  ];

  const surface = !hasTime ? (
    <View testID={testID} style={[surfaceStyle, styles.column]}>
      {content}
    </View>
  ) : overlaid ? (
    <View testID={testID} style={[surfaceStyle, styles.column]}>
      {content}
      <View style={styles.overlaidTime}>{timeNode}</View>
    </View>
  ) : timeBelow ? (
    <View testID={testID} style={[surfaceStyle, styles.column]}>
      {content}
      <View style={styles.timeBelow}>{timeNode}</View>
    </View>
  ) : (
    // Non-text compact rows (tokens, deleted placeholders): nowrap avoids Yoga's shrink-to-fit wrap height mismatch.
    <View testID={testID} style={[surfaceStyle, styles.inline]}>
      <View style={styles.inlineContent}>{content}</View>
      <View style={styles.inlineTime}>{timeNode}</View>
    </View>
  );
  const tamaguiContent =
    !plain && (!stringChildren || (time !== null && typeof time === "object"));

  const row = (renderBubble: (content: ReactNode) => ReactNode) => (
    <View
      {...props}
      style={[
        styles.row,
        outgoing ? styles.rowOutgoing : styles.rowIncoming,
        (groupPosition === "single" || groupPosition === "first") &&
          styles.startsGroup,
      ]}
    >
      {renderBubble(
        <>
          {outgoing && tamaguiContent ? (
            <Theme name="outgoing">{surface}</Theme>
          ) : (
            surface
          )}
          {accessory ? (
            // A zero-width anchor on the bubble's edge lets the accessory overflow outward.
            <View
              style={[
                styles.accessory,
                outgoing ? styles.accessoryOutgoing : styles.accessoryIncoming,
              ]}
            >
              {accessory}
            </View>
          ) : null}
        </>,
      )}
      {footer}
    </View>
  );

  return (
    <MessagePaletteContext value={palette}>
      {onLongPress || onSwipeReply ? (
        <MessageGestures
          onLongPress={onLongPress}
          liftKey={liftKey}
          onSwipeReply={onSwipeReply}
          onSwipeArm={onSwipeArm}
        >
          {({ renderBubble }) => row(renderBubble)}
        </MessageGestures>
      ) : (
        row(bubbleFrame)
      )}
    </MessagePaletteContext>
  );
}

const cornersFor = (
  outgoing: boolean,
): Record<MessageGroupPosition, ReturnType<typeof groupedCorners>> => ({
  single: groupedCorners(outgoing, "single"),
  first: groupedCorners(outgoing, "first"),
  middle: groupedCorners(outgoing, "middle"),
  last: groupedCorners(outgoing, "last"),
});

const cornerStyles = {
  incoming: cornersFor(false),
  outgoing: cornersFor(true),
};

// Mirrors the Tamagui `Stack` and `Row` of the web bubble: both keep `minWidth: 0`, and a `Row` centers its items.
const styles = StyleSheet.create({
  row: { maxWidth: "85%", gap: space.xs, minWidth: 0 },
  rowIncoming: { alignSelf: "flex-start", alignItems: "flex-start" },
  rowOutgoing: { alignSelf: "flex-end", alignItems: "flex-end" },
  startsGroup: { marginTop: space.sm },
  // The frame `MessageGestures` gives the bubble when the gesture layer is skipped.
  bubbleFrame: { position: "relative", maxWidth: "100%" },
  surface: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minWidth: 0,
  },
  pending: { opacity: opacity.dimmed },
  column: { gap: space.xs },
  overlaidTime: {
    position: "absolute",
    right: space.md,
    bottom: space.sm,
    pointerEvents: "none",
  },
  timeBelow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: space.md,
    minWidth: 0,
  },
  inline: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "flex-end",
    gap: space.sm,
  },
  inlineContent: { gap: space.xs, flexShrink: 1, minWidth: 0 },
  inlineTime: {
    flexDirection: "row",
    flexShrink: 0,
    justifyContent: "flex-end",
    alignItems: "center",
    gap: space.md,
    minWidth: 0,
  },
  timeWithSeen: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xxs,
    flexShrink: 0,
    minWidth: 0,
  },
  icon: { flexShrink: 0 },
  accessory: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 0,
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },
  accessoryIncoming: { right: 0, justifyContent: "flex-start" },
  accessoryOutgoing: { left: 0, justifyContent: "flex-end" },
});
