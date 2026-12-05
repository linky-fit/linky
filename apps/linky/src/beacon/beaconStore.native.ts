import { makeBeaconStore } from "@linky-fit/linky-core/lib/beaconStore";
import { withE2eBeaconFeed } from "../e2e/beaconFeed";
import { listenForE2eBeaconLinks } from "../e2e/beaconLinks.native";
import { appConfig } from "../platform/config";
import { deviceKv } from "../platform/deviceStorage.native";
import {
  beaconModulePort,
  clearBeaconModuleState,
  stopBeaconModuleConfirmed,
} from "./beaconModulePort";

if (appConfig.isE2e) listenForE2eBeaconLinks();

const beaconPort = appConfig.isE2e
  ? withE2eBeaconFeed(beaconModulePort)
  : beaconModulePort;

export const beaconStore = makeBeaconStore(beaconPort, deviceKv);

/** The service outlives a restart of the JavaScript, so a signed-out start stops what an earlier one left running. */
export const stopNativeBeacon = (): void => beaconPort.stop();

/** Stops the beacon and waits for native to settle the stop; false when native failed or never answered. */
export const stopNativeBeaconConfirmed = stopBeaconModuleConfirmed;

/** Forgets what native stored for the beacon, at sign-out. */
export const clearBeaconDeviceState = (): void => void clearBeaconModuleState();
