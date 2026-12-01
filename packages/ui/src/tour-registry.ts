import type { TourTarget } from "./guided-tour";
import { size, space } from "./tokens";

interface WindowSize {
  readonly width: number;
  readonly height: number;
}

/** The elements registered under each tour target name. */
export interface TourTargetRegistry {
  /** Registers `node` under `name`; the returned function removes it. */
  add(name: string, node: object): () => void;
  nodes(name: string): ReadonlyArray<object>;
}

export const makeTourTargetRegistry = (): TourTargetRegistry => {
  const byName = new Map<string, Set<object>>();
  return {
    add(name, node) {
      const nodes = byName.get(name) ?? new Set<object>();
      byName.set(name, nodes.add(node));
      return () => {
        nodes.delete(node);
      };
    },
    nodes: (name) => [...(byName.get(name) ?? [])],
  };
};

const HIGHLIGHT_PADDING = 8;

/** The highlight around an element: padded and kept inside the window. */
export const tourHighlight = (
  { top, left, width, height }: TourTarget,
  window: WindowSize,
): TourTarget => ({
  top: Math.max(top - HIGHLIGHT_PADDING, HIGHLIGHT_PADDING),
  left: Math.max(left - HIGHLIGHT_PADDING, HIGHLIGHT_PADDING),
  width: Math.min(width + HIGHLIGHT_PADDING * 2, window.width - 16),
  height: Math.min(height + HIGHLIGHT_PADDING * 2, window.height - 16),
});

const onScreen = (rect: TourTarget, window: WindowSize) =>
  rect.width > 0 &&
  rect.height > 0 &&
  rect.top < window.height &&
  rect.left < window.width &&
  rect.top + rect.height > 0 &&
  rect.left + rect.width > 0;

/** The topmost, then leftmost, of the rects that are on screen. */
export const firstOnScreen = (
  rects: ReadonlyArray<TourTarget | null>,
  window: WindowSize,
): TourTarget | null =>
  rects
    .filter((rect): rect is TourTarget => rect !== null)
    .filter((rect) => onScreen(rect, window))
    .sort((a, b) => a.top - b.top || a.left - b.left)[0] ?? null;

export const sameRect = (a: TourTarget | null, b: TourTarget | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height);

/** How often a shown target is measured again, so the highlight follows scrolling, resizing and screen changes. */
export const TOUR_MEASURE_MS = 150;

/** The card's top or bottom edge clears the window edge by this much, and a bottom tab bar, which may be the next highlighted target. */
const CARD_TOP = space.huge;
const CARD_BOTTOM = size.row + space.xl;

/** Where the card goes, on the half of the room above the keyboard away from the target, and how tall it may grow. */
export const tourCardPlacement = (
  target: TourTarget | null,
  windowHeight: number,
  keyboardHeight = 0,
) => {
  const room = windowHeight - keyboardHeight;
  const bottom = keyboardHeight > 0 ? keyboardHeight + space.md : CARD_BOTTOM;
  const below = target !== null && target.top + target.height / 2 > room / 2;
  const free = below
    ? target.top - CARD_TOP - space.md
    : windowHeight -
      bottom -
      (target ? target.top + target.height + space.md : CARD_TOP);
  return {
    edge: below ? { top: CARD_TOP } : { bottom },
    // At most half the room, so large text never hides the app; without room beside the target it covers part of it, as a card of fixed height would.
    maxHeight: Math.min(Math.max(free, room / 2 - CARD_TOP), room / 2),
  };
};
