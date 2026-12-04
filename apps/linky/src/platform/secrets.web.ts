import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import {
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
  tryLocalStorageRemove,
  tryLocalStorageSet,
} from "./browserStorage.web";

/** A browser keeps the identity secrets in localStorage, under their own keys. */
export const readBrowserSecret = (key: string): SecretRead => {
  const secret = asNonEmptyString(safeLocalStorageGet(key));
  return secret === null
    ? { _tag: "Missing" }
    : { _tag: "Found", value: secret };
};

const writeBrowserSecret = (key: string, value: string): void => {
  const normalized = asNonEmptyString(value);
  if (normalized) safeLocalStorageSet(key, normalized);
  else safeLocalStorageRemove(key);
};

export const browserSecretStore: SecretStore = {
  read: (key) => Promise.resolve(asNonEmptyString(safeLocalStorageGet(key))),
  writeSet: (entries) => {
    for (const [key, value] of Object.entries(entries))
      writeBrowserSecret(key, value);
    return Promise.resolve();
  },
  remove: (key) => Promise.resolve(safeLocalStorageRemove(key)),
};

/** The Expo app's read: storage that throws is unavailable, which boot tells apart from an empty device. */
export const readBrowserSecretOrFailure = (key: string): SecretRead => {
  try {
    const secret = asNonEmptyString(localStorage.getItem(key));
    return secret === null
      ? { _tag: "Missing" }
      : { _tag: "Found", value: secret };
  } catch (error) {
    return {
      _tag: "Unavailable",
      cause: getUnknownErrorMessage(error, "localStorage read failed"),
    };
  }
};

/**
 * The Expo app's store: a read that throws rejects instead of reading as
 * absent, and a write or removal the storage refuses rejects instead of
 * passing for done.
 */
export const strictBrowserSecretStore: SecretStore = {
  read: (key) => {
    const read = readBrowserSecretOrFailure(key);
    if (read._tag === "Unavailable")
      return Promise.reject(new Error(read.cause));
    return Promise.resolve(read._tag === "Found" ? read.value : null);
  },
  writeSet: async (entries) => {
    const refused = Object.entries(entries)
      .filter(([key, value]) => {
        const normalized = asNonEmptyString(value);
        return normalized === null
          ? !tryLocalStorageRemove(key)
          : !tryLocalStorageSet(key, normalized);
      })
      .map(([key]) => key);
    if (refused.length > 0) throw new SecretsNotSaved(refused);
  },
  remove: async (key) => {
    if (!tryLocalStorageRemove(key))
      throw new Error(`The browser's storage did not remove ${key}`);
  },
};
