import { useAtomValue } from "@linky-fit/linkstr-react";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";

// The port answers whether the device is online but reports no change.
const ONLINE_POLL_MS = 3000;

export interface NetworkReady {
  /** Keep signaling alive through a network handoff or a native background call. */
  readonly ready: boolean;
  /** Counts the times the app became ready, so work that failed can retry on each. */
  readonly readyCount: number;
}

/** Whether network catch-up may run now; first render uses local state only. */
export const useNetworkReady = (inCall = false): NetworkReady => {
  const { lifecycle } = useAtomValue(platformAtom);
  const [state, setState] = useState<NetworkReady>({
    ready: false,
    readyCount: 0,
  });

  useEffect(() => {
    const update = () =>
      setState((previous) => {
        const ready =
          (inCall && Platform.OS !== "web") ||
          (AppState.currentState === "active" &&
            (inCall || lifecycle.isOnline()));
        if (ready === previous.ready) return previous;
        return {
          ready,
          readyCount: previous.readyCount + (ready ? 1 : 0),
        };
      });
    update();
    const subscription = AppState.addEventListener("change", update);
    const timer = setInterval(update, ONLINE_POLL_MS);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [lifecycle, inCall]);

  return state;
};
