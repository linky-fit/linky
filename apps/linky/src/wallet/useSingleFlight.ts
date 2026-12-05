import { useCallback, useRef, useState } from "react";

/**
 * Runs `action` one call at a time: a call while one runs is dropped, so a
 * double tap on a confirm button moves money once. `busy` shows the run.
 */
export const useSingleFlight = <A = void>(
  action: (argument: A) => Promise<void>,
) => {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (argument: A): Promise<void> => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        await action(argument);
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [action],
  );
  return { busy, run };
};
