import { AppState } from "react-native";

/** Calls `listener` when the app leaves the foreground, where the OS may suspend its timers; returns the unsubscribe. */
export const subscribeAppHidden = (listener: () => void): (() => void) => {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state !== "active") listener();
  });
  return () => subscription.remove();
};
