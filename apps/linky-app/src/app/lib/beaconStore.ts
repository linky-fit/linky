import { makeBeaconStore } from "@linky-fit/linky-core/lib/beaconStore";
import { capacitorBeaconPort } from "../../platform/nativeBridge";
import { localStorageKv } from "../../utils/storage";

export type {
  BeaconPeers,
  BeaconSnapshot,
  NearbyContact,
} from "@linky-fit/linky-core/lib/beaconStore";

export const beaconStore = makeBeaconStore(capacitorBeaconPort, localStorageKv);

export const { stopBeaconForIdentityChange } = beaconStore;
