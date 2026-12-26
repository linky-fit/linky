import * as Network from "expo-network";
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

/** Calls `wake` whenever a relay connection may have died unnoticed: also when the phone connects to another network. */
export const subscribeRelayWakeups = (wake: () => void): (() => void) => {
  const unsubscribe = subscribeWakeups(wake);
  let connectedBy: Network.NetworkStateType | undefined;
  const network = Network.addNetworkStateListener(({ isConnected, type }) => {
    const previous = connectedBy;
    connectedBy = isConnected === false ? undefined : type;
    if (connectedBy !== undefined && connectedBy !== previous) wake();
  });
  return () => {
    unsubscribe();
    network.remove();
  };
};
