import * as Network from "expo-network";
import { AppState } from "react-native";

/** The OS suspends a backgrounded app, so background work waits for the foreground. */
export const runsWhileHidden = false;

/** Calls `wake` when the app comes back to the foreground or the phone connects to another network; returns the unsubscribe. */
export const subscribeWakeups = (wake: () => void): (() => void) => {
  let connectedBy: Network.NetworkStateType | undefined;
  const network = Network.addNetworkStateListener(({ isConnected, type }) => {
    const previous = connectedBy;
    connectedBy = isConnected === false ? undefined : type;
    if (connectedBy !== undefined && connectedBy !== previous) wake();
  });
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") wake();
  });
  return () => {
    network.remove();
    appState.remove();
  };
};
