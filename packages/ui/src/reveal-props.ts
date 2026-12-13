import { useRef, type ReactNode } from "react";

export interface RevealProgress {
  get(): number;
}
export interface RevealSunk {
  set(value: number): void;
}

export interface RevealProps {
  shown: boolean;
  axis: "x" | "y";
  openProgress?: RevealProgress | undefined;
  sunk?: RevealSunk | undefined;
  children: ReactNode;
}

export function useLastShown(shown: boolean, children: ReactNode): ReactNode {
  const last = useRef(children);
  /* eslint-disable react-hooks/refs -- render that shows children records them */
  if (shown) last.current = children;
  return last.current;
  /* eslint-enable react-hooks/refs */
}
