import type { ReactNode } from "react";

/** How far a touch drags a bubble to the right to arm a reply on release. */
export const swipeReplyThreshold = 48;
/** A touch starting this close to the screen's left edge belongs to the system back gesture, not to a swipe reply. */
export const swipeReplySystemEdge = 30;
// Soft rubber-band stretch allowed past the reply threshold so the bubble never hits a hard wall.
const MAX_OVERDRAG = 16;

/** How far the bubble follows a rightward finger drag `dx`: 1:1 up to the threshold, then soft rubber-band resistance. */
export const swipeReplyTravel = (dx: number): number => {
  if (dx <= 0) return 0;
  if (dx <= swipeReplyThreshold) return dx;
  return (
    swipeReplyThreshold +
    MAX_OVERDRAG * (1 - Math.exp(-(dx - swipeReplyThreshold) / MAX_OVERDRAG))
  );
};

export interface SwipeReplyProps {
  readonly onSwipeReply?: (() => void) | undefined;
  readonly onSwipeArm?: (() => void) | undefined;
  readonly onSwipeStart?: (() => void) | undefined;
  readonly onSwipeEnd?: (() => void) | undefined;
  /** Renders the row around the bubble; receives the bubble wrapper that slides and shows the reply icon. */
  readonly children: (slot: {
    readonly renderBubble: (content: ReactNode) => ReactNode;
  }) => ReactNode;
}
