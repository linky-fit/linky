import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { BEACON_KEYS_STORAGE_KEY } from "@linky-fit/linky-core/lib/beaconKeys";
import { readKvJson } from "@linky-fit/linky-core/utils/storage";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Schema } from "effect";
import { beaconStore, stopNativeBeaconConfirmed } from "./beaconStore";

let changing = false;
const listeners = new Set<() => void>();

/** Set while this launch is changing the identity; the key table stops deriving keys for it. */
export const isIdentityChanging = (): boolean => changing;

const setChanging = (next: boolean): void => {
  changing = next;
  for (const listener of listeners) listener();
};

/** The identity change did not happen and this launch stays on its identity: the key table runs again and the beacon waits for its switch. */
export const identityChangeAbandoned = (): void => {
  beaconStore.abandonIdentityChange();
  setChanging(false);
};

export const subscribeIdentityChanging = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * Stops the beacon before the device changes identity and waits for native to
 * settle the stop, then forgets the identity's cached beacon keys. False when
 * native failed or never answered: the identity change must not go ahead.
 */
export const stopBeaconBeforeIdentityChange = async (
  kv: KeyValueStorage,
): Promise<boolean> => {
  setChanging(true);
  beaconStore.stopBeaconForIdentityChange();
  if (!(await stopNativeBeaconConfirmed())) {
    reportAppLog({
      tag: "beacon.stopNotConfirmed",
      summary: "The beacon did not confirm it stopped; the identity stays",
      payload: {},
    });
    identityChangeAbandoned();
    return false;
  }
  kv.removeItem(BEACON_KEYS_STORAGE_KEY);
  return true;
};

const CachedOwner = Schema.NullOr(Schema.Struct({ owner: Schema.String }));

/** At start, before the beacon reads it: drops a key cache another identity left, which a key-table update could write back before the restart. */
export const forgetOtherIdentitysBeaconKeys = (
  kv: KeyValueStorage,
  pubkey: string | null,
): void => {
  const cached = readKvJson(kv, BEACON_KEYS_STORAGE_KEY, CachedOwner, null);
  if (cached !== null && cached.owner !== pubkey)
    kv.removeItem(BEACON_KEYS_STORAGE_KEY);
};
