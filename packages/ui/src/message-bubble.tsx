import type { ReactNode } from "react";
import { Linking, Platform, type ViewProps } from "react-native";
import { Anchor, isWeb, Theme, View } from "tamagui";
import { Icon } from "./icons";
import { Row, Stack, Text } from "./layout";
import { MessageGestures } from "./message-gestures";
import type { MessageGesturesProps } from "./message-gestures-props";
import { textVariant } from "./styles";
import { opacity, radius } from "./tokens";

export type MessageGroupPosition = "single" | "first" | "middle" | "last";

export interface MessageBubbleProps
  extends
    Pick<
      ViewProps,
      | "accessible"
      | "accessibilityLabel"
      | "accessibilityHint"
      | "accessibilityRole"
      | "aria-label"
    >,
    Pick<
      MessageGesturesProps,
      "onLongPress" | "liftKey" | "onSwipeReply" | "onSwipeArm"
    > {
  readonly [attribute: `data-${string}`]: string | undefined;
  onMouseEnter?: (() => void) | undefined;
  onMouseLeave?: (() => void) | undefined;
  onContextMenu?: ((event: { preventDefault: () => void }) => void) | undefined;
  direction: "incoming" | "outgoing";
  children: ReactNode;
  time?: ReactNode;
  timeTone?: "muted" | "warning" | undefined;
  seenLabel?: string | undefined;
  pending?: boolean | undefined;
  timeBelow?: boolean | undefined;
  timeOverlay?: boolean | undefined;
  plain?: boolean | undefined;
  textLabel?: string | undefined;
  groupPosition?: MessageGroupPosition | undefined;
  footer?: ReactNode;
  accessory?: ReactNode;
  testID?: string | undefined;
}

const groupedCorners = (outgoing: boolean, pos: MessageGroupPosition) => {
  const top =
    pos === "middle" || pos === "last" ? radius.messageJoin : radius.message;
  const bottom =
    pos === "first" || pos === "middle" ? radius.messageJoin : radius.message;
  return {
    borderTopLeftRadius: outgoing ? radius.message : top,
    borderBottomLeftRadius: outgoing ? radius.message : bottom,
    borderTopRightRadius: outgoing ? top : radius.message,
    borderBottomRightRadius: outgoing ? bottom : radius.message,
  };
};

export function MessageTimeReserve({
  label,
  withIcon = false,
}: {
  label?: string | undefined;
  withIcon?: boolean | undefined;
}) {
  if (!label && !withIcon) return null;
  const exact = (label ?? "").replace(/ /g, "\u00A0");
  const reserved = ` \u00A0\u00A0${exact}${withIcon ? "\u00A0\u2003\u00A0\u2060" : ""}`;
  return (
    <Text
      variant="caption"
      color="$transparent"
      userSelect="none"
      selectable={false}
      aria-hidden
      importantForAccessibility="no"
      style={
        isWeb
          ? { visibility: "hidden" }
          : Platform.OS === "android"
            ? { color: "rgba(0,0,0,0.004)" }
            : undefined
      }
    >
      {reserved}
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
  if (isWeb) {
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
  return (
    <Text
      role="link"
      suppressHighlighting
      onPress={() => void Linking.openURL(href)}
      color="$infoText"
      textDecorationLine="underline"
    >
      {children}
    </Text>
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
  const hasTime = Boolean(time) || seenLabel !== undefined;
  const isStr = typeof children === "string";
  const reservedTime =
    hasTime &&
    !timeBelow &&
    typeof time === "string" &&
    (plain || (!timeOverlay && isStr))
      ? time
      : undefined;
  const overlaid =
    hasTime && !timeBelow && (timeOverlay || reservedTime !== undefined);

  const timeText =
    typeof time === "string" ? (
      time ? (
        <Text
          variant="caption"
          color={timeTone === "warning" ? "$warningText" : "$colorMuted"}
        >
          {time}
        </Text>
      ) : null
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

  const content =
    plain || isStr ? (
      <Text
        userSelect="text"
        selectable
        aria-label={
          !isWeb && reservedTime !== undefined
            ? (textLabel ?? (isStr ? children : undefined))
            : undefined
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

  const surfaceProps = {
    testID,
    paddingHorizontal: "$md",
    paddingVertical: "$sm",
    ...groupedCorners(outgoing, groupPosition),
    backgroundColor: outgoing ? "$background" : "$bubble",
    opacity: pending ? opacity.dimmed : 1,
  } as const;

  const surface =
    hasTime && !overlaid && !timeBelow ? (
      <Row {...surfaceProps} flexWrap="nowrap" alignItems="flex-end" gap="$sm">
        <Stack gap="$xs" flexShrink={1}>
          {content}
        </Stack>
        <Row flexShrink={0} justifyContent="flex-end">
          {timeNode}
        </Row>
      </Row>
    ) : (
      <Stack
        {...surfaceProps}
        {...(overlaid ? { position: "relative" } : {})}
        gap="$xs"
      >
        {content}
        {overlaid ? (
          <View
            position="absolute"
            right="$md"
            bottom="$sm"
            pointerEvents="none"
          >
            {timeNode}
          </View>
        ) : hasTime ? (
          <Row justifyContent="flex-end">{timeNode}</Row>
        ) : null}
      </Stack>
    );

  const renderRow = (renderBubble: (c: ReactNode) => ReactNode) => (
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
          <Theme name={outgoing ? "outgoing" : null}>{surface}</Theme>
          {accessory ? (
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
  );

  if (!onLongPress && !onSwipeReply) {
    return renderRow((c) => (
      <View position="relative" maxWidth="100%">
        {c}
      </View>
    ));
  }
  return (
    <MessageGestures
      onLongPress={onLongPress}
      liftKey={liftKey}
      onSwipeReply={onSwipeReply}
      onSwipeArm={onSwipeArm}
    >
      {({ renderBubble }) => renderRow(renderBubble)}
    </MessageGestures>
  );
}
