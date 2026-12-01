import { AppState } from "react-native";

/** The OS suspends a backgrounded app, so background work waits for the foreground. */
export const runsWhileHidden = false;

/** Calls `wake` when the app comes back to the foreground; returns the unsubscribe. */
export const subscribeWakeups = (wake: () => void): (() => void) => {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") wake();
  });
  return () => subscription.remove();
};
