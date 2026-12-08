import type { ReactNode } from "react";

export interface RevealProps {
  /** Whether the children are in place; on the way out it keeps drawing the last children it showed. */
  shown: boolean;
  /** The size that grows and shrinks: the width in a row, the height in a column. */
  axis: "x" | "y";
  children: ReactNode;
}
