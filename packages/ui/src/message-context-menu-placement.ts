import type { MessageLiftFrame, MessageLiftHold } from "./message-lift";
import { size, space } from "./tokens";

const GAP = space.sm;
const EDGE = space.sm;
const BAR_PADDING = space.xs;
const EMOJI_GAP = space.xxs;
const ITEM = size.control;
/** The height of the quick reactions bar. */
export const messageContextMenuReactionsHeight = ITEM + 2 * BAR_PADDING;
/** The width of the actions menu. */
export const messageContextMenuWidth = size.qr;

/** Where the preview moves so the emojis fit above it and the menu below, both inside the safe area. */
export const placeMessageContextMenu = ({
  anchor,
  screenHeight,
  safeTop,
  safeBottom,
  reactionsHeight,
  menuHeight,
}: {
  anchor: MessageLiftFrame;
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

export interface MessageContextMenuLayout {
  readonly previewTop: number;
  readonly previewHeight: number;
  readonly reactions: MessageLiftFrame | null;
  readonly actions: MessageLiftFrame | null;
}

/** Lays the lifted row, its quick reactions and its actions out in the host, both bars along the bubble's `side` edge. */
export const layoutMessageContextMenu = ({
  hold,
  side,
  reactionCount,
  actionCount,
  windowHeight,
  safeTop,
  safeBottom,
}: {
  hold: MessageLiftHold;
  side: "start" | "end";
  reactionCount: number;
  actionCount: number;
  windowHeight: number;
  safeTop: number;
  safeBottom: number;
}): MessageContextMenuLayout => {
  const { host, bubble } = hold;
  const reactionsHeight =
    reactionCount > 0 ? messageContextMenuReactionsHeight : 0;
  const menuHeight = actionCount > 0 ? actionCount * ITEM + 2 * BAR_PADDING : 0;
  const { previewTop, previewHeight } = placeMessageContextMenu({
    anchor: hold.row,
    screenHeight: host.height,
    safeTop: Math.max(0, safeTop - host.pageY),
    safeBottom: Math.max(
      0,
      host.pageY + host.height - (windowHeight - safeBottom),
    ),
    reactionsHeight,
    menuHeight,
  });
  const alongSide = (width: number) =>
    Math.min(
      Math.max(
        side === "end" ? bubble.x + bubble.width - width : bubble.x,
        EDGE,
      ),
      host.width - width - EDGE,
    );
  const reactionsWidth =
    reactionCount * ITEM + (reactionCount - 1) * EMOJI_GAP + 2 * BAR_PADDING;
  return {
    previewTop,
    previewHeight,
    reactions:
      reactionCount > 0
        ? {
            x: alongSide(reactionsWidth),
            y: previewTop - GAP - reactionsHeight,
            width: reactionsWidth,
            height: reactionsHeight,
          }
        : null,
    actions:
      actionCount > 0
        ? {
            x: alongSide(messageContextMenuWidth),
            y: previewTop + previewHeight + GAP,
            width: messageContextMenuWidth,
            height: menuHeight,
          }
        : null,
  };
};

/** What a held finger points at: a quick reaction (the last one may be More) or an action. */
export type MessageContextMenuTarget =
  | { readonly kind: "reaction"; readonly index: number }
  | { readonly kind: "action"; readonly index: number };

export const sameMessageContextMenuTarget = (
  a: MessageContextMenuTarget | null,
  b: MessageContextMenuTarget | null,
) => {
  "worklet";
  return a?.kind === b?.kind && a?.index === b?.index;
};

// An emoji answers a little above the bar, as in Signal, and down to the lifted message, so releasing on the message picks nothing.
const REACTION_REACH_ABOVE = 20;
const REACTION_REACH_BELOW = GAP;

/** The reaction or action under a point, laid out as `layoutMessageContextMenu` places them. */
export const messageContextMenuTargetAt = ({
  point,
  reactions,
  reactionCount,
  actions,
  actionCount,
}: {
  point: { x: number; y: number };
  reactions: MessageLiftFrame | null;
  reactionCount: number;
  actions: MessageLiftFrame | null;
  actionCount: number;
}): MessageContextMenuTarget | null => {
  "worklet";
  const inside = (from: number, value: number, length: number) =>
    value >= from && value < from + length;
  if (
    actions &&
    inside(actions.x, point.x, actions.width) &&
    inside(actions.y, point.y, actions.height)
  ) {
    const index = Math.floor((point.y - actions.y - BAR_PADDING) / ITEM);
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
    const pitch = ITEM + EMOJI_GAP;
    const index = Math.floor(
      (point.x - reactions.x - BAR_PADDING + EMOJI_GAP / 2) / pitch,
    );
    return {
      kind: "reaction",
      index: Math.min(Math.max(index, 0), reactionCount - 1),
    };
  }
  return null;
};
