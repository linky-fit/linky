import type { Pubkey } from "@linky-fit/linkstr";
import type * as LCon from "@linky-fit/linky-core/lib/contacts";
const channel = <A>() => {
  const set = new Set<(v: A) => void>();
  return {
    emit: (v: A) => {
      for (const fn of set) fn(v);
    },
    on: (fn: (v: A) => void) => {
      set.add(fn);
      return () => void set.delete(fn);
    },
  };
};
const permissions = channel<LCon.BeaconPermissionState>();
const nearby = channel<ReadonlyArray<LCon.NativeBeaconSighting>>();
let permission: LCon.BeaconPermissionState | null = null;
export const e2eBeaconFeed = {
  permission: (state: LCon.BeaconPermissionState): void => {
    permission = state;
    permissions.emit(state);
  },
  nearby: (
    sightings: ReadonlyArray<{
      readonly pubkey: Pubkey;
      readonly state: LCon.NativeBeaconSighting["state"];
    }>,
  ): void =>
    nearby.emit(sightings.map((s) => ({ ...s, lastSeenMs: Date.now() }))),
};
export const withE2eBeaconFeed = (port: LCon.BeaconPort): LCon.BeaconPort => ({
  ...port,
  permissionState: () => permission ?? port.permissionState(),
  requestPermissions: () => {
    if (permission === null) return port.requestPermissions();
    permissions.emit(permission);
    return true;
  },
  onPermission: (l) => {
    const a = port.onPermission(l);
    const b = permissions.on(l);
    return () => {
      a();
      b();
    };
  },
  onNearby: (l) => {
    const a = port.onNearby(l);
    const b = nearby.on(l);
    return () => {
      a();
      b();
    };
  },
});
