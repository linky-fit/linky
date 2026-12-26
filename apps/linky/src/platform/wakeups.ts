/** A hidden tab keeps its timers running, so background work does not wait for the page to show. */
export const runsWhileHidden = true;

/** Calls `wake` when the browser comes back online or the page into view; returns the unsubscribe. */
export const subscribeWakeups = (wake: () => void): (() => void) => {
  const onVisible = () => {
    if (document.visibilityState === "visible") wake();
  };
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("online", wake);
    document.removeEventListener("visibilitychange", onVisible);
  };
};

/** Calls `wake` whenever a relay connection may have died unnoticed. */
export const subscribeRelayWakeups = subscribeWakeups;
