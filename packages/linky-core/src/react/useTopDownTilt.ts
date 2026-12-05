import React from "react";
import {
  gravityYToElevationDeg,
  nextTopDownState,
  type SubscribeGravityY,
} from "../lib/topDownTilt";
import { useLatest } from "./useLatest";

/**
 * Reports transitions of the phone being held with the top of the screen
 * pointing down (the "show my screen to someone across from me" gesture),
 * from the gravity the platform's sensors report.
 */
export const useTopDownTilt = ({
  enabled,
  onChange,
  subscribeGravityY,
}: {
  enabled: boolean;
  onChange: (topDown: boolean) => void;
  subscribeGravityY: SubscribeGravityY;
}): void => {
  const onChangeRef = useLatest(onChange);

  React.useEffect(() => {
    if (!enabled) return;

    let topDown = false;
    const report = (next: boolean) => onChangeRef.current(next);
    const unsubscribe = subscribeGravityY((gravityY) => {
      const next = nextTopDownState(topDown, gravityYToElevationDeg(gravityY));
      if (next === topDown) return;
      topDown = next;
      report(next);
    });

    return () => {
      unsubscribe();
      if (topDown) report(false);
    };
  }, [enabled, onChangeRef, subscribeGravityY]);
};
