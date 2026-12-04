import type { Pubkey } from "@linky-fit/linkstr";
import React from "react";
import type { BeaconState } from "../../lib/beaconCodec";
import type {
  BeaconPermissionState,
  NativeBeaconStatus,
} from "../../lib/beaconPort";
import type { BeaconTrade } from "../../lib/beaconSettings";
import type {
  BeaconSnapshot,
  BeaconStore,
  NearbyContact,
} from "../../lib/beaconStore";
import type { OnboardingBeacon } from "../guide/useContactsOnboardingProgress";

const selectPermission = (snapshot: BeaconSnapshot) => snapshot.permission;

const selectNearbyContacts = (snapshot: BeaconSnapshot) =>
  snapshot.nearbyContacts;

const selectNearbyIdentities = (snapshot: BeaconSnapshot) =>
  snapshot.nearbyIdentities;

const selectCanScan = (snapshot: BeaconSnapshot) =>
  snapshot.supported && snapshot.permission === "granted";

export interface UseBeacon {
  readonly enabled: boolean;
  /** `true` asks for the Bluetooth permissions when needed; the service starts once they are granted. */
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly trade: BeaconTrade;
  readonly setTrade: (trade: BeaconTrade) => void;
  readonly permission: BeaconPermissionState;
  readonly requestPermissions: () => void;
  readonly status: NativeBeaconStatus;
  readonly introSeen: boolean;
  readonly markIntroSeen: () => void;
  readonly keyCount: number;
}

/** The beacon hooks over one app's store. */
export const makeBeaconHooks = (store: BeaconStore) => {
  const useBeaconSnapshot = <A>(select: (snapshot: BeaconSnapshot) => A): A =>
    React.useSyncExternalStore(store.subscribeBeacon, () =>
      select(store.getBeaconSnapshot()),
    );

  /** A device that can advertise; the web reports `unsupported`. */
  const useBeaconSupport = (): boolean =>
    useBeaconSnapshot(selectPermission) !== "unsupported";

  const setEnabled = async (enabled: boolean): Promise<void> => {
    store.setBeaconEnabled(enabled);
    if (enabled && store.getBeaconSnapshot().permission !== "granted")
      await store.requestBeaconPermissions();
  };

  const requestPermissions = (): void => {
    void store.requestBeaconPermissions();
  };

  const useBeacon = (): UseBeacon => {
    const snapshot = useBeaconSnapshot((current) => current);
    return {
      enabled: snapshot.enabled,
      setEnabled,
      trade: snapshot.trade,
      setTrade: store.setBeaconTrade,
      permission: snapshot.permission,
      requestPermissions,
      status: snapshot.status,
      introSeen: snapshot.introSeen,
      markIntroSeen: store.markBeaconIntroSeen,
      keyCount: snapshot.keyCount,
    };
  };

  /** The beacon as the onboarding checklist reads it. */
  const useOnboardingBeacon = (): OnboardingBeacon => ({
    enabled: useBeacon().enabled,
    supported: useBeaconSupport(),
  });

  const useNearbyContacts = (): ReadonlyArray<NearbyContact> =>
    useBeaconSnapshot(selectNearbyContacts);

  const useNearbyContact = (pubkey: Pubkey | null): BeaconState | null =>
    useBeaconSnapshot(
      (snapshot) =>
        snapshot.nearbyContacts.find((contact) => contact.pubkey === pubkey)
          ?.state ?? null,
    );

  /** Npubs seen by the identity scan that are not contacts yet. */
  const useNearbyIdentities = (): ReadonlyArray<Pubkey> =>
    useBeaconSnapshot(selectNearbyIdentities);

  /** Scans for identity packets while mounted, the beacon is supported and the Bluetooth permissions are granted. */
  const useIdentityScan = (): void => {
    const canScan = useBeaconSnapshot(selectCanScan);
    React.useEffect(() => {
      if (!canScan) return;
      store.startIdentityScan();
      return () => {
        store.stopIdentityScan();
        store.clearBeaconIdentities();
      };
    }, [canScan]);
  };

  return {
    useBeaconSupport,
    useBeacon,
    useOnboardingBeacon,
    useNearbyContacts,
    useNearbyContact,
    useNearbyIdentities,
    useIdentityScan,
  };
};
