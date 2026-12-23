import type { SubscribeReconnect } from "@linky-fit/linky-core/react/wallet/useResumeOnLaunchAndOnline";

/** The wallet's resumers get no reconnect signal. */
export const NO_RECONNECT: SubscribeReconnect = () => () => {};
