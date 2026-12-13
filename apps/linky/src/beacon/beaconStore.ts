import { noBeaconPort } from "@linky-fit/linky-core/lib/beaconPort";
import { makeBeaconStore } from "@linky-fit/linky-core/lib/beaconStore";
import { withE2eBeaconFeed } from "../e2e/beaconFeed";
import { localStorageKv } from "../platform/browserStorage.web";
import { appConfig } from "../platform/config";

const beaconPort = appConfig.isE2e
  ? withE2eBeaconFeed(noBeaconPort)
  : noBeaconPort;
export const beaconStore = makeBeaconStore(beaconPort, localStorageKv);
export const clearBeaconDeviceState = (): void => {};
export const stopNativeBeaconConfirmed = (): Promise<boolean> =>
  Promise.resolve(true);
export const stopNativeBeacon = (): void => beaconPort.stop();
