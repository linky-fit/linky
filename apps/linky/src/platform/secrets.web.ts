import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import {
  tryLocalStorageRemove,
  tryLocalStorageSet,
} from "./browserStorage.web";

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

export const strictBrowserSecretStore: SecretStore = {
  read: (key) => {
    const read = readBrowserSecretOrFailure(key);
    return read._tag === "Unavailable"
      ? Promise.reject(new Error(read.cause))
      : Promise.resolve(read._tag === "Found" ? read.value : null);
  },
  writeSet: async (entries) => {
    const refused = Object.entries(entries)
      .filter(([k, v]) => {
        const n = asNonEmptyString(v);
        return n === null
          ? !tryLocalStorageRemove(k)
          : !tryLocalStorageSet(k, n);
      })
      .map(([k]) => k);
    if (refused.length > 0) throw new SecretsNotSaved(refused);
  },
  remove: async (key) => {
    if (!tryLocalStorageRemove(key))
      throw new Error(`The browser's storage did not remove ${key}`);
  },
};
