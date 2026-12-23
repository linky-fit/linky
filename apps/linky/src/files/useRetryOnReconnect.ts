import { useAtomValue } from "@linky-fit/linkstr-react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useEffect, useRef } from "react";
import { useNetworkReady } from "../shell/useNetworkReady";

/** Calls `retry` when the device comes back online; a failure while it stays online, or a return to the foreground, retries nothing. */
export const useRetryOnReconnect = (retry: () => void): void => {
  const { lifecycle } = useAtomValue(platformAtom);
  const { ready } = useNetworkReady();
  const latest = useLatest(retry);
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!lifecycle.isOnline()) wasOffline.current = true;
    else if (ready && wasOffline.current) {
      wasOffline.current = false;
      latest.current();
    }
  }, [latest, lifecycle, ready]);
};
