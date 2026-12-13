import React from "react";
import {
  gravityYToElevationDeg,
  nextTopDownState,
  type SubscribeGravityY,
} from "../lib/topDownTilt";
import { useLatest } from "./useLatest";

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
