import React from "react";
import { usePushToast } from "./shell";

const ARMED_MS = 5_000;

/**
 * Two-tap confirmation for destructive actions: the first `confirm` arms it
 * for a few seconds and shows `hint` for as long, the second runs the action.
 */
export const useArmedAction = (hint: string) => {
  const pushToast = usePushToast();
  const [armed, setArmed] = React.useState(false);

  React.useEffect(() => {
    if (!armed) return;
    const dismissHint = pushToast(hint, { durationMs: ARMED_MS });
    const timeoutId = setTimeout(() => setArmed(false), ARMED_MS);
    return () => {
      clearTimeout(timeoutId);
      dismissHint();
    };
  }, [armed, hint, pushToast]);

  const confirm = (action: () => void) => {
    setArmed(!armed);
    if (armed) action();
  };

  return { armed, confirm };
};
