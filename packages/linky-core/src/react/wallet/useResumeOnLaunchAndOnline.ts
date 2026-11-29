import React from "react";

/** Calls `listener` each time the device can reach the network again; returns the unsubscribe. */
export type SubscribeReconnect = (listener: () => void) => () => void;

/**
 * Runs `resume` once per function identity (a new instance arrives with each
 * composed runtime) and again on every `subscribeReconnect` signal, because
 * work interrupted while offline waits for the next resume pass.
 */
export const useResumeOnLaunchAndOnline = (
  resume: (() => void) | null,
  subscribeReconnect: SubscribeReconnect,
): void => {
  const resumedForRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    if (resume === null) return;
    if (resumedForRef.current !== resume) {
      resumedForRef.current = resume;
      resume();
    }
    return subscribeReconnect(resume);
  }, [resume, subscribeReconnect]);
};
