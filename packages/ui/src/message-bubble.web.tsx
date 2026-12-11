import type { ReactNode } from "react";
import { Anchor, Theme, View } from "tamagui";
import { Icon } from "./icons";
import { Row, Stack, Text } from "./layout";
import { groupedCorners } from "./message-bubble-props";
import type { MessageBubbleProps } from "./message-bubble-props";
import { MessageGestures } from "./message-gestures";
import { textVariant } from "./styles";
import { opacity } from "./tokens";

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
      variant="caption"
      color="$transparent"
      userSelect="none"
      aria-hidden
      style={{ visibility: "hidden" }}
    >
      {` \u00A0\u00A0${exactLabel}${iconSpace}`}
    </Text>
  );
}

export function MessageLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Anchor
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      color="$infoText"
      textDecorationLine="underline"
      fontFamily="$body"
      {...textVariant("body")}
    >
      {children}
    </Anchor>
  );
}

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
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept off the outer view: the hidden time reserve needs no label on the web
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
  const startsGroup = groupPosition === "single" || groupPosition === "first";
  const corners = groupedCorners(outgoing, groupPosition);
  const bubbleFill = outgoing ? "$background" : "$bubble";
  const bubbleOpacity = pending ? opacity.dimmed : 1;
  const hasTime = Boolean(time) || seenLabel !== undefined;
  const timeText =
    typeof time === "string" ? (
      <Text
        variant="caption"
        color={timeTone === "warning" ? "$warningText" : "$colorMuted"}
      >
        {time}
      </Text>
    ) : (
      time
    );
  const timeNode =
    seenLabel === undefined ? (
      timeText
    ) : (
      <Row gap="$xxs" flexShrink={0}>
        {time ? timeText : null}
        <Stack role="img" aria-label={seenLabel}>
          <Icon name="CheckCheck" size="sm" color="$colorMuted" />
        </Stack>
      </Row>
    );
  const inlineText = plain || typeof children === "string";
  const autoOverlay =
    !timeBelow &&
    (plain || (!timeOverlay && typeof children === "string")) &&
    typeof time === "string"
      ? { text: children, time }
      : null;
  const overlaid =
    hasTime && !timeBelow && (timeOverlay || autoOverlay !== null);
  const surfaceProps = {
    testID,
    paddingHorizontal: "$md",
    paddingVertical: "$sm",
    ...corners,
    backgroundColor: bubbleFill,
    opacity: bubbleOpacity,
  } as const;
  const content = inlineText ? (
    <Text userSelect="text">{children}</Text>
  ) : (
    children
  );

  const renderSurface = () => {
    if (!hasTime) {
      return (
        <Stack {...surfaceProps} gap="$xs">
          {content}
        </Stack>
      );
    }
    if (overlaid) {
      return (
        <Stack {...surfaceProps} position="relative" gap="$xs">
          {autoOverlay ? (
            <Text userSelect="text">
              {autoOverlay.text}
              <MessageTimeReserve
                label={autoOverlay.time}
                withIcon={seenLabel !== undefined}
              />
            </Text>
          ) : (
            content
          )}
          <View
            position="absolute"
            right="$md"
            bottom="$sm"
            pointerEvents="none"
          >
            {timeNode}
          </View>
        </Stack>
      );
    }
    if (timeBelow) {
      return (
        <Stack {...surfaceProps} gap="$xs">
          {content}
          <Row justifyContent="flex-end">{timeNode}</Row>
        </Stack>
      );
    }
    // Non-text compact rows (tokens, deleted placeholders): nowrap avoids Yoga's shrink-to-fit wrap height mismatch.
    return (
      <Row {...surfaceProps} flexWrap="nowrap" alignItems="flex-end" gap="$sm">
        <Stack gap="$xs" flexShrink={1}>
          {content}
        </Stack>
        <Row flexShrink={0} justifyContent="flex-end">
          {timeNode}
        </Row>
      </Row>
    );
  };

  return (
    <MessageGestures
      onLongPress={onLongPress}
      liftKey={liftKey}
      onSwipeReply={onSwipeReply}
      onSwipeArm={onSwipeArm}
    >
      {({ renderBubble }) => (
        <Stack
          {...props}
          alignSelf={outgoing ? "flex-end" : "flex-start"}
          alignItems={outgoing ? "flex-end" : "flex-start"}
          maxWidth="85%"
          gap="$xs"
          marginTop={startsGroup ? "$sm" : "$none"}
        >
          {renderBubble(
            <>
              <Theme name={outgoing ? "outgoing" : null}>
                {renderSurface()}
              </Theme>
              {accessory ? (
                // A zero-width anchor on the bubble's edge lets the accessory overflow outward.
                <Row
                  position="absolute"
                  top="$none"
                  bottom="$none"
                  width="$none"
                  gap="$none"
                  justifyContent={outgoing ? "flex-end" : "flex-start"}
                  {...(outgoing ? { left: "$none" } : { right: "$none" })}
                >
                  {accessory}
                </Row>
              ) : null}
            </>,
          )}
          {footer}
        </Stack>
      )}
    </MessageGestures>
  );
}
