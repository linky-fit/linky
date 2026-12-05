import { makeBeaconHooks } from "@linky-fit/linky-core/react/beacon/useBeacon";
import { beaconStore } from "./beaconStore";

export const {
  useBeacon,
  useBeaconSupport,
  useIdentityScan,
  useNearbyContact,
  useNearbyContacts,
  useNearbyIdentities,
  useOnboardingBeacon,
} = makeBeaconHooks(beaconStore);
