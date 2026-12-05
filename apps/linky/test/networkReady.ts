import type { SubscribeReconnect } from "@linky-fit/linky-core/react/wallet/useResumeOnLaunchAndOnline";
import { makeTestAppRegistry, testPlatformPorts } from "./webAppRegistry";

/** The wallet's resumers get no reconnect signal; `useNetworkReady` restarts them, as WalletSync wires it. */
export const NO_RECONNECT: SubscribeReconnect = () => () => {};

/** A registry whose platform reports the device online as the test sets it; `useNetworkReady` reads it on its 3 s poll. */
export const makeOnlineRegistry = () => {
  const device = { online: true };
  const ports = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: {
      ...ports,
      lifecycle: { ...ports.lifecycle, isOnline: () => device.online },
    },
  });
  return {
    registry,
    setOnline: (online: boolean) => {
      device.online = online;
    },
  };
};
