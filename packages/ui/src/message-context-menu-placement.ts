import { space } from "./tokens";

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
