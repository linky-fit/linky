import { Suspense, type ReactNode } from "react";
import { HydrationScreen, StoreHydration } from "./HydrationScreen";

/** Holds a restored account on the hydration screen until its data has arrived. */
export function HydrationGate({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  if (!active) return children;
  return (
    <Suspense fallback={<HydrationScreen />}>
      <StoreHydration>{children}</StoreHydration>
    </Suspense>
  );
}
