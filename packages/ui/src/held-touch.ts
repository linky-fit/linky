/** A point in the window, as a touch event's `pageX` and `pageY` give it. */
export interface HeldTouchPoint {
  readonly x: number;
  readonly y: number;
}

export interface HeldTouchFollower {
  readonly move: (point: HeldTouchPoint) => void;
  readonly release: (point: HeldTouchPoint) => void;
}

let follower: HeldTouchFollower | null = null;
let origin: HeldTouchPoint | null = null;

/**
 * The finger that long-pressed a message and has not lifted yet: the bubble
 * keeps owning the touch and reports it here, so the menu it opened in a
 * portal can follow it and choose what the finger lifts on.
 */
export const heldTouch = {
  /** Where the finger was when the hold opened the menu. */
  start(point: HeldTouchPoint): void {
    origin = point;
  },
  get origin(): HeldTouchPoint | null {
    return origin;
  },
  /** Follows the held finger until the returned function stops it. */
  follow(next: HeldTouchFollower): () => void {
    follower = next;
    return () => {
      if (follower === next) follower = null;
    };
  },
  move(point: HeldTouchPoint): void {
    follower?.move(point);
  },
  release(point: HeldTouchPoint): void {
    follower?.release(point);
  },
};
