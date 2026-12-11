import type { ReactNode } from "react";

/** How far a touch drags a bubble to the right to arm a reply on release. */
export const swipeReplyThreshold = 48;
/** A touch starting this close to the screen's left edge belongs to the system back gesture, not to a swipe reply. */
export const swipeReplySystemEdge = 30;
/** Travel before a touch stops being a press: the bubble then takes a swipe, the list a scroll. */
export const swipeReplySlop = 10;
// Soft rubber-band stretch allowed past the reply threshold so the bubble never hits a hard wall.
const MAX_OVERDRAG = 16;

/** How far the bubble follows a rightward finger drag `dx`: 1:1 up to the threshold, then soft rubber-band resistance. */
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
  /** Runs once the finger has held the bubble long enough, while it is still down; on native the finger then steers the conversation's `MessageContextMenu`. */
  readonly onLongPress?: (() => void) | undefined;
  /** Names the bubble to the conversation's `MessageContextMenu`, which hides it while its lifted copy is up. */
  readonly liftKey?: string | undefined;
  readonly onSwipeReply?: (() => void) | undefined;
  readonly onSwipeArm?: (() => void) | undefined;
  /** Renders the row around the bubble; receives the bubble wrapper that slides and shrinks under a press. */
  readonly children: (slot: {
    readonly renderBubble: (content: ReactNode) => ReactNode;
  }) => ReactNode;
}

/** How small a pressed bubble gets just before its menu lifts it, where the lifted copy starts growing back. */
export const pressedMessageScale = 0.95;
