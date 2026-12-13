import type { MessageLiftFrame, MessageLiftHold } from "./message-lift";
import { size, space } from "./tokens";

const GAP = space.sm;
const PAD = space.xs;
const EMOJI_GAP = space.xxs;
const ITEM = size.control;
const REACH_ABOVE = 20;

export const messageContextMenuReactionsHeight = ITEM + 2 * PAD;
export const messageContextMenuWidth = size.qr;

export const placeMessageContextMenu = (p: {
  anchor: MessageLiftFrame;
  screenHeight: number;
  safeTop: number;
  safeBottom: number;
  reactionsHeight: number;
  menuHeight: number;
}) => {
  const top =
    p.safeTop + GAP + (p.reactionsHeight > 0 ? p.reactionsHeight + GAP : 0);
  const bottom = p.screenHeight - p.safeBottom - GAP - p.menuHeight - GAP;
  const previewHeight = Math.max(0, Math.min(p.anchor.height, bottom - top));
  const previewTop = Math.min(
    Math.max(p.anchor.y, top),
    bottom - previewHeight,
  );
  return { previewTop, previewHeight };
};

export interface MessageContextMenuLayout {
  readonly previewTop: number;
  readonly previewHeight: number;
  readonly reactions: MessageLiftFrame | null;
  readonly actions: MessageLiftFrame | null;
}

export const layoutMessageContextMenu = (p: {
  hold: MessageLiftHold;
  side: "start" | "end";
  reactionCount: number;
  actionCount: number;
  windowHeight: number;
  safeTop: number;
  safeBottom: number;
}): MessageContextMenuLayout => {
  const { host, bubble } = p.hold;
  const reactionsHeight =
    p.reactionCount > 0 ? messageContextMenuReactionsHeight : 0;
  const menuHeight = p.actionCount > 0 ? p.actionCount * ITEM + 2 * PAD : 0;
  const { previewTop, previewHeight } = placeMessageContextMenu({
    anchor: p.hold.row,
    screenHeight: host.height,
    safeTop: Math.max(0, p.safeTop - host.pageY),
    safeBottom: Math.max(
      0,
      host.pageY + host.height - (p.windowHeight - p.safeBottom),
    ),
    reactionsHeight,
    menuHeight,
  });
  const alongSide = (w: number) =>
    Math.min(
      Math.max(p.side === "end" ? bubble.x + bubble.width - w : bubble.x, GAP),
      host.width - w - GAP,
    );
  const rW =
    p.reactionCount * ITEM + (p.reactionCount - 1) * EMOJI_GAP + 2 * PAD;
  return {
    previewTop,
    previewHeight,
    reactions:
      p.reactionCount > 0
        ? {
            x: alongSide(rW),
            y: previewTop - GAP - reactionsHeight,
            width: rW,
            height: reactionsHeight,
          }
        : null,
    actions:
      p.actionCount > 0
        ? {
            x: alongSide(messageContextMenuWidth),
            y: previewTop + previewHeight + GAP,
            width: messageContextMenuWidth,
            height: menuHeight,
          }
        : null,
  };
};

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

export const messageContextMenuTargetAt = (p: {
  point: { x: number; y: number };
  reactions: MessageLiftFrame | null;
  reactionCount: number;
  actions: MessageLiftFrame | null;
  actionCount: number;
}): MessageContextMenuTarget | null => {
  "worklet";
  const hit = (from: number, val: number, len: number) =>
    val >= from && val < from + len;
  const { point, reactions, actions } = p;
  if (
    actions &&
    hit(actions.x, point.x, actions.width) &&
    hit(actions.y, point.y, actions.height)
  ) {
    const i = Math.floor((point.y - actions.y - PAD) / ITEM);
    return i >= 0 && i < p.actionCount ? { kind: "action", index: i } : null;
  }
  if (
    reactions &&
    hit(reactions.x, point.x, reactions.width) &&
    hit(
      reactions.y - REACH_ABOVE,
      point.y,
      REACH_ABOVE + reactions.height + GAP,
    )
  ) {
    const i = Math.floor(
      (point.x - reactions.x - PAD + EMOJI_GAP / 2) / (ITEM + EMOJI_GAP),
    );
    return {
      kind: "reaction",
      index: Math.min(Math.max(i, 0), p.reactionCount - 1),
    };
  }
  return null;
};
