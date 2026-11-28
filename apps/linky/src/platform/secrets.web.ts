import type { SecretStore } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import {
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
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
