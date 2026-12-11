import type { ReactNode } from "react";
import type { ViewProps } from "react-native";
import type { MessageGesturesProps } from "./message-gestures-props";
import { radius } from "./tokens";

/** Where a message sits in a run of messages from one sender; the corners facing its neighbours tighten. */
export type MessageGroupPosition = "single" | "first" | "middle" | "last";

/** Reach the message's outer element on the web only. */
interface MessageBubbleWebProps {
  readonly [attribute: `data-${string}`]: string | undefined;
  onMouseEnter?: (() => void) | undefined;
  onMouseLeave?: (() => void) | undefined;
  onContextMenu?: ((event: { preventDefault: () => void }) => void) | undefined;
}

/** The accessibility props reach the message's outer view. */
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
    >,
    MessageBubbleWebProps {
  direction: "incoming" | "outgoing";
  children: ReactNode;
  /** Sits at the bubble's end, beside short text and below long content; a string renders as a caption in `timeTone`. */
  time?: ReactNode;
  /** Colors a string `time`; defaults to muted. */
  timeTone?: "muted" | "warning" | undefined;
  /** Shows a seen check after a string `time` and names it for assistive tech. */
  seenLabel?: string | undefined;
  /** Not yet delivered: dimmed. */
  pending?: boolean | undefined;
  /** Puts the time on its own line under the content, e.g. under a card's actions. */
  timeBelow?: boolean | undefined;
  /** Overlays the time in the bottom-right corner over inline space reserved by `MessageTimeReserve`. */
  timeOverlay?: boolean | undefined;
  /**
   * Children are inline message text (strings and `MessageLink`s): the bubble sets them as one selectable body text,
   * overlays a string `time` at its end, and on native renders them without a Tamagui theme.
   */
  plain?: boolean | undefined;
  /** Read by assistive tech on native instead of plain text whose time is overlaid; defaults to string children. */
  textLabel?: string | undefined;
  /** Defaults to a message on its own. */
  groupPosition?: MessageGroupPosition | undefined;
  /** Content below the bubble, e.g. reactions. */
  footer?: ReactNode;
  /** Shown beside the bubble on the inner side, outside its width, e.g. an actions button. */
  accessory?: ReactNode;
  testID?: string | undefined;
}

/** Each corner is set on its own: a shorthand radius would override the joined corners. */
export const groupedCorners = (
  outgoing: boolean,
  position: MessageGroupPosition,
) => {
  const joinsAbove = position === "middle" || position === "last";
  const joinsBelow = position === "first" || position === "middle";
  const top = joinsAbove ? radius.messageJoin : radius.message;
  const bottom = joinsBelow ? radius.messageJoin : radius.message;
  return {
    borderTopLeftRadius: outgoing ? radius.message : top,
    borderBottomLeftRadius: outgoing ? radius.message : bottom,
    borderTopRightRadius: outgoing ? top : radius.message,
    borderBottomRightRadius: outgoing ? bottom : radius.message,
  };
};
