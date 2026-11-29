import type { SubscribeReconnect } from "@linky-fit/linky-core/react/wallet/useResumeOnLaunchAndOnline";

/** The browser's `online` event, the reconnect signal the wallet resumers wait for. */
export const subscribeOnline: SubscribeReconnect = (listener) => {
  window.addEventListener("online", listener);
  return () => window.removeEventListener("online", listener);
};
