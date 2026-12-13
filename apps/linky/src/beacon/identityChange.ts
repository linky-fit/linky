import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { BEACON_KEYS_STORAGE_KEY } from "@linky-fit/linky-core/lib/beaconKeys";
import { readKvJson } from "@linky-fit/linky-core/utils/storage";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Schema } from "effect";
import { beaconStore, stopNativeBeaconConfirmed } from "./beaconStore";

let changing = false;
const listeners = new Set<() => void>();
const setChanging = (next: boolean): void => {
  changing = next;
  for (const l of listeners) l();
};

export const isIdentityChanging = (): boolean => changing;
export const identityChangeAbandoned = (): void => {
  beaconStore.abandonIdentityChange();
  setChanging(false);
};
export const subscribeIdentityChanging = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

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
export const forgetOtherIdentitysBeaconKeys = (
  kv: KeyValueStorage,
  pubkey: string | null,
): void => {
  const cached = readKvJson(kv, BEACON_KEYS_STORAGE_KEY, CachedOwner, null);
  if (cached !== null && cached.owner !== pubkey)
    kv.removeItem(BEACON_KEYS_STORAGE_KEY);
};
