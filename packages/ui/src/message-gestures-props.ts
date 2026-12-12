import type { ReactNode } from "react";

export const swipeReplyThreshold = 48;
export const swipeReplySystemEdge = 30;
export const swipeReplySlop = 10;
export const pressedMessageScale = 0.95;
const MAX_OVERDRAG = 16;

export const swipeReplyTravel = (dx: number): number => {
  "worklet";
  if (dx <= 0) return 0;
  if (dx <= swipeReplyThreshold) return dx;
  return (
    swipeReplyThreshold +
    MAX_OVERDRAG * (1 - Math.exp(-(dx - swipeReplyThreshold) / MAX_OVERDRAG))
  );
};

export interface MessageGesturesProps {
  readonly onLongPress?: (() => void) | undefined;
  readonly liftKey?: string | undefined;
  readonly onSwipeReply?: (() => void) | undefined;
  readonly onSwipeArm?: (() => void) | undefined;
  readonly children: (slot: {
    readonly renderBubble: (content: ReactNode) => ReactNode;
  }) => ReactNode;
}
