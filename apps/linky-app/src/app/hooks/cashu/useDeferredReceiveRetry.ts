import {
  useDeferredReceiveRetry as useCoreDeferredReceiveRetry,
  type UseDeferredReceiveRetryParams,
} from "@linky-fit/linky-core/react/wallet/useDeferredReceiveRetry";
import { useDeferredOnlineReady } from "../../../hooks/useDeferredOnlineReady";
import { subscribeOnline } from "../../../hooks/subscribeOnline";

/** `useDeferredReceiveRetry` once startup network work may begin and on the browser's `online` event. */
export const useDeferredReceiveRetry = (
  params: Omit<
    UseDeferredReceiveRetryParams,
    "onlineReady" | "subscribeReconnect"
  >,
): void =>
  useCoreDeferredReceiveRetry({
    ...params,
    onlineReady: useDeferredOnlineReady(),
    subscribeReconnect: subscribeOnline,
  });
