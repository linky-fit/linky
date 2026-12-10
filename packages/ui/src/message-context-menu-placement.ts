import { size, space } from "./tokens";

/** A message's frame in the window, as `measureInWindow` gives it. */
export interface MessageContextMenuAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Measures the live window frame of a message, e.g. right before closing after a keyboard dismissal shifted it. */
export type MeasureMessageContextMenuAnchor = (
  callback: (anchor: MessageContextMenuAnchor | null) => void,
) => void;

const GAP = space.sm;
const EDGE = space.sm;

/** Where the preview moves so the emojis fit above it and the menu below, both inside the safe area. */
export const placeMessageContextMenu = ({
  anchor,
  screenHeight,
  safeTop,
  safeBottom,
  reactionsHeight,
  menuHeight,
}: {
  anchor: MessageContextMenuAnchor;
  screenHeight: number;
  safeTop: number;
  safeBottom: number;
  reactionsHeight: number;
  menuHeight: number;
}) => {
  const top =
    safeTop + EDGE + (reactionsHeight > 0 ? reactionsHeight + GAP : 0);
  const bottom = screenHeight - safeBottom - EDGE - menuHeight - GAP;
  const previewHeight = Math.max(0, Math.min(anchor.height, bottom - top));
  const previewTop = Math.min(Math.max(anchor.y, top), bottom - previewHeight);
  return { previewTop, previewHeight };
};

/** A view's frame in the window, untouched by its transforms. */
export type MessageContextMenuFrame = MessageContextMenuAnchor;

/** What a held finger points at: a quick reaction (the last one may be More) or an action. */
export type MessageContextMenuTarget =
  | { readonly kind: "reaction"; readonly index: number }
  | { readonly kind: "action"; readonly index: number };

// An emoji answers a little above the bar, as in Signal, and down to the lifted message, so releasing on the message picks nothing.
const REACTION_REACH_ABOVE = 20;
const REACTION_REACH_BELOW = GAP;
const inside = (from: number, value: number, length: number) =>
  value >= from && value < from + length;

/** The reaction or action under a point, laid out as `MessageContextMenu` draws them. */
export const messageContextMenuTargetAt = ({
  point,
  reactions,
  reactionCount,
  actions,
  actionCount,
}: {
  point: { x: number; y: number };
  reactions: MessageContextMenuFrame | null;
  reactionCount: number;
  actions: MessageContextMenuFrame | null;
  actionCount: number;
}): MessageContextMenuTarget | null => {
  if (
    actions &&
    inside(actions.x, point.x, actions.width) &&
    inside(actions.y, point.y, actions.height)
  ) {
    const index = Math.floor((point.y - actions.y - space.xs) / size.control);
    return index >= 0 && index < actionCount ? { kind: "action", index } : null;
  }
  if (
    reactions &&
    inside(reactions.x, point.x, reactions.width) &&
    inside(
      reactions.y - REACTION_REACH_ABOVE,
      point.y,
      REACTION_REACH_ABOVE + reactions.height + REACTION_REACH_BELOW,
    )
  ) {
    const pitch = size.control + space.xxs;
    const index = Math.floor(
      (point.x - reactions.x - space.xs + space.xxs / 2) / pitch,
    );
    return {
      kind: "reaction",
      index: Math.min(Math.max(index, 0), reactionCount - 1),
    };
  }
  return null;
};
