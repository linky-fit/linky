import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import { makeUrlDigestSalt } from "@linky-fit/linky-core/utils/urlDigest";

const SERVICE_URL_SALT_KEY = "linky.serviceUrlSalt";

/** The device's key for `serviceUrlId`, created on first read. */
export const readServiceUrlSalt = (kv: KeyValuePort): string => {
  const stored = kv.getItem(SERVICE_URL_SALT_KEY);
  if (stored) return stored;
  const salt = makeUrlDigestSalt();
  kv.setItem(SERVICE_URL_SALT_KEY, salt);
  return salt;
};

export const serviceUrlSaltAtom = kvSeededAtom(readServiceUrlSalt);
