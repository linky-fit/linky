import { makeBeaconHooks } from "@linky-fit/linky-core/react/contacts";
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
