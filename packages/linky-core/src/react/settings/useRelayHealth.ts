import type { RelayHealthState } from "@linky-fit/linkstr";
import {
  AsyncResult,
  relayHealthAtom,
  useAtomValue,
} from "@linky-fit/linkstr-react";

type Health = ReadonlyMap<string, RelayHealthState>;
type Dot = "checking" | "connected" | "disconnected";
const EMPTY: Health = new Map();
export const useRelayHealth = (): Health => {
  const r = useAtomValue(relayHealthAtom);
  return AsyncResult.isSuccess(r) ? r.value : EMPTY;
};
export const relayDotState = (h?: RelayHealthState): Dot =>
  !h || h.state === "connecting"
    ? "checking"
    : h.state === "connected"
      ? "connected"
      : "disconnected";
export const countConnectedRelays = (urls: readonly string[], h: Health) =>
  urls.filter((u) => h.get(u)?.state === "connected").length;
export const overallRelayStatus = (urls: readonly string[], h: Health): Dot =>
  !urls.length
    ? "disconnected"
    : countConnectedRelays(urls, h) > 0
      ? "connected"
      : urls.some((u) => relayDotState(h.get(u)) === "checking")
        ? "checking"
        : "disconnected";
