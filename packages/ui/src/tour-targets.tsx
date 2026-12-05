import { useState, type ReactNode } from "react";
import { TourRegistryContext, TourScopeContext } from "./tour-hooks";
import { makeTourTargetRegistry } from "./tour-registry";

/** Holds the tour targets of everything inside; mount it once around the app and its tour. */
export function TourTargets({ children }: { readonly children: ReactNode }) {
  const [registry] = useState(makeTourTargetRegistry);
  return (
    <TourRegistryContext.Provider value={registry}>
      {children}
    </TourRegistryContext.Provider>
  );
}

/** Registers the targets inside only while `active`, e.g. while their screen is the one on top. */
export function TourTargetScope({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  return (
    <TourScopeContext.Provider value={active}>
      {children}
    </TourScopeContext.Provider>
  );
}
