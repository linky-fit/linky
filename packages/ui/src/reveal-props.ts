import { useRef, type ReactNode } from "react";

/** Shared-value progress source (`0..1` while driving an open reveal, `< 0` when inactive). */
export interface RevealProgress {
  get(): number;
}

/** Where a sinking reveal writes the height it currently hides. */
export interface RevealSunk {
  set(value: number): void;
}

export interface RevealProps {
  /** Whether the children are in place; on the way out it keeps drawing the last children it showed. */
  shown: boolean;
  /** The size that grows and shrinks: the width in a row, the height in a column. */
  axis: "x" | "y";
  /** Drives an opening transition on the UI thread (e.g. synced with an external keyboard animation) while `>= 0`. */
  openProgress?: RevealProgress | undefined;
  /**
   * Native only: the box keeps its full size, fades, and writes the height it hides here on the UI thread, for a caller
   * that draws it below an edge by that much. No layout moves, so the reveal keeps its frames while React commits.
   */
  sunk?: RevealSunk | undefined;
  children: ReactNode;
}

/** `children` while `shown`; afterwards the children last shown, since a caller stops rendering what leaves. */
export function useLastShown(shown: boolean, children: ReactNode): ReactNode {
  const last = useRef(children);
  /* eslint-disable react-hooks/refs -- a render that shows children is the one that must record them */
  if (shown) last.current = children;
  return last.current;
  /* eslint-enable react-hooks/refs */
}
