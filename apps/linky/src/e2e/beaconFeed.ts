import type { Pubkey } from "@linky-fit/linkstr";
import type {
  BeaconPermissionState,
  BeaconPort,
  NativeBeaconSighting,
} from "@linky-fit/linky-core/lib/beaconPort";

type Listener<A> = (value: A) => void;

const listeners = <A>() => {
  const set = new Set<Listener<A>>();
  return {
    emit: (value: A) => {
      for (const listener of set) listener(value);
    },
    on: (listener: Listener<A>) => {
      set.add(listener);
      return () => void set.delete(listener);
    },
  };
};

const permissions = listeners<BeaconPermissionState>();
const nearby = listeners<ReadonlyArray<NativeBeaconSighting>>();
let permission: BeaconPermissionState | null = null;

/** What an E2E run plays into the beacon port in place of a radio: a permission and sightings. */
export const e2eBeaconFeed = {
  /** The permission the device reports from now on, as if native had answered. */
  permission: (state: BeaconPermissionState): void => {
    permission = state;
    permissions.emit(state);
  },
  /** Contacts whose beacon is received now; seen now, so they stay until the next call. */
  nearby: (
    sightings: ReadonlyArray<{
      readonly pubkey: Pubkey;
      readonly state: NativeBeaconSighting["state"];
    }>,
  ): void =>
    nearby.emit(
      sightings.map((sighting) => ({ ...sighting, lastSeenMs: Date.now() })),
    ),
};

/** `port` with the E2E feed played over it; built only when the app runs for E2E tests. */
export const withE2eBeaconFeed = (port: BeaconPort): BeaconPort => ({
  ...port,
  permissionState: () => permission ?? port.permissionState(),
  requestPermissions: () => {
    if (permission === null) return port.requestPermissions();
    permissions.emit(permission);
    return true;
  },
  onPermission: (listener) => {
    const offPort = port.onPermission(listener);
    const offFeed = permissions.on(listener);
    return () => {
      offPort();
      offFeed();
    };
  },
  onNearby: (listener) => {
    const offPort = port.onNearby(listener);
    const offFeed = nearby.on(listener);
    return () => {
      offPort();
      offFeed();
    };
  },
});
