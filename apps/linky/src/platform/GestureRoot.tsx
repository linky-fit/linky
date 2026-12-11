import type { ReactNode } from "react";

/** The web has no native gesture handlers to host, so it adds no view to the layout. */
export function GestureRoot({ children }: { readonly children: ReactNode }) {
  return children;
}
