import { noBeaconPort } from "@linky-fit/linky-core/lib/beaconPort";
import { makeBeaconStore } from "@linky-fit/linky-core/lib/beaconStore";
import { withE2eBeaconFeed } from "../e2e/beaconFeed";
import { localStorageKv } from "../platform/browserStorage.web";
import { appConfig } from "../platform/config";

/** A browser has no beacon, as in the Vite app; an E2E run plays one in. */
const beaconPort = appConfig.isE2e
  ? withE2eBeaconFeed(noBeaconPort)
  : noBeaconPort;

export const beaconStore = makeBeaconStore(beaconPort, localStorageKv);

/** Native keeps nothing a browser could clear. */
export const clearBeaconDeviceState = (): void => {};

/** A browser has no radio to wait on. */
export const stopNativeBeaconConfirmed = (): Promise<boolean> =>
  Promise.resolve(true);

/** Stops what an earlier start left running, at a signed-out start. */
export const stopNativeBeacon = (): void => beaconPort.stop();
