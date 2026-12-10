import type { ReactNode } from "react";

/** Shared-value progress source (`0..1` while driving an open reveal, `< 0` when inactive). */
export interface RevealProgress {
  get(): number;
}

export interface RevealProps {
  /** Whether the children are in place; on the way out it keeps drawing the last children it showed. */
  shown: boolean;
  /** The size that grows and shrinks: the width in a row, the height in a column. */
  axis: "x" | "y";
  /** Drives an opening transition on the UI thread (e.g. synced with an external keyboard animation) while `>= 0`. */
  openProgress?: RevealProgress | undefined;
  children: ReactNode;
}
