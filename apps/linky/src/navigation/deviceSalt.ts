import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import { makeDigestSalt } from "@linky-fit/linky-core/utils/saltedDigest";

const DEVICE_SALT_KEY = "linky.deviceSalt";

/** The device's key for `saltedId`, created on first read. */
export const readDeviceSalt = (kv: KeyValuePort): string => {
  const stored = kv.getItem(DEVICE_SALT_KEY);
  if (stored) return stored;
  const salt = makeDigestSalt();
  kv.setItem(DEVICE_SALT_KEY, salt);
  return salt;
};

export const deviceSaltAtom = kvSeededAtom(readDeviceSalt);
