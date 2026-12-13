import type { Pubkey } from "@linky-fit/linkstr";
import { useEffect, useSyncExternalStore } from "react";
import type { BeaconSnapshot, BeaconStore } from "../../lib/beaconStore";

export type UseBeacon = Pick<
  BeaconSnapshot,
  "enabled" | "trade" | "permission" | "status" | "introSeen" | "keyCount"
> & {
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly setTrade: BeaconStore["setBeaconTrade"];
  readonly requestPermissions: () => void;
  readonly markIntroSeen: BeaconStore["markBeaconIntroSeen"];
};

export const makeBeaconHooks = (s: BeaconStore) => {
  const useS = <A>(f: (x: BeaconSnapshot) => A) =>
    useSyncExternalStore(s.subscribeBeacon, () => f(s.getBeaconSnapshot()));
  const useBeaconSupport = () => useS((x) => x.permission) !== "unsupported";
  const setEnabled = async (on: boolean) => {
    s.setBeaconEnabled(on);
    if (on && s.getBeaconSnapshot().permission !== "granted")
      await s.requestBeaconPermissions();
  };
  const requestPermissions = () => void s.requestBeaconPermissions();
  const useBeacon = (): UseBeacon => ({
    ...useSyncExternalStore(s.subscribeBeacon, s.getBeaconSnapshot),
    setEnabled,
    setTrade: s.setBeaconTrade,
    requestPermissions,
    markIntroSeen: s.markBeaconIntroSeen,
  });
  return {
    useBeaconSupport,
    useBeacon,
    useOnboardingBeacon: () => ({
      enabled: useBeacon().enabled,
      supported: useBeaconSupport(),
    }),
    useNearbyContacts: () => useS((x) => x.nearbyContacts),
    useNearbyContact: (pk: Pubkey | null) =>
      useS((x) => x.nearbyContacts.find((c) => c.pubkey === pk)?.state ?? null),
    useNearbyIdentities: () => useS((x) => x.nearbyIdentities),
    useIdentityScan: () => {
      const ok = useS((x) => x.supported && x.permission === "granted");
      useEffect(() => {
        if (!ok) return;
        s.startIdentityScan();
        return () => (s.stopIdentityScan(), s.clearBeaconIdentities());
      }, [ok]);
    },
  };
};
