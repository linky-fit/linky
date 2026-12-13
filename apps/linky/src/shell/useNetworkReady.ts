import { useAtomValue } from "@linky-fit/linkstr-react";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

export interface NetworkReady {
  readonly ready: boolean;
  readonly readyCount: number;
}

export const useNetworkReady = (): NetworkReady => {
  const { lifecycle } = useAtomValue(platformAtom);
  const [state, setState] = useState<NetworkReady>({
    ready: false,
    readyCount: 0,
  });
  useEffect(() => {
    const update = () =>
      setState((prev) => {
        const ready =
          AppState.currentState === "active" && lifecycle.isOnline();
        return ready === prev.ready
          ? prev
          : { ready, readyCount: prev.readyCount + (ready ? 1 : 0) };
      });
    update();
    const sub = AppState.addEventListener("change", update);
    const timer = setInterval(update, 3000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [lifecycle]);
  return state;
};
