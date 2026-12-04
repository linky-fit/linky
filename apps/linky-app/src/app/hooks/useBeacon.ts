import { makeBeaconHooks } from "@linky-fit/linky-core/react/beacon/useBeacon";
import { beaconStore } from "../lib/beaconStore";

export type { UseBeacon } from "@linky-fit/linky-core/react/beacon/useBeacon";

export const {
  useBeacon,
  useBeaconSupport,
  useIdentityScan,
  useNearbyContact,
  useNearbyContacts,
  useNearbyIdentities,
  useOnboardingBeacon,
} = makeBeaconHooks(beaconStore);
