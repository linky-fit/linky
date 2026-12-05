import type { ReactNode } from "react";

/** The web opens a restored account at once, as the Vite app does; each screen shows the Evolu wait status until its data has arrived. */
export function HydrationGate({
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  return children;
}
