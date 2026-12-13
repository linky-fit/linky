import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";

export interface SecureStoreApi {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
  readonly deleteItemAsync: (key: string) => Promise<void>;
}

export const makeNativeSecrets = (api: SecureStoreApi) => {
  const read = async (key: string): Promise<SecretRead> => {
    try {
      const value = asNonEmptyString(await api.getItemAsync(key));
      return value === null ? { _tag: "Missing" } : { _tag: "Found", value };
    } catch (e) {
      return {
        _tag: "Unavailable",
        cause: getUnknownErrorMessage(e, "secure storage read failed"),
      };
    }
  };
  const write = async (key: string, value: string): Promise<boolean> => {
    const norm = asNonEmptyString(value);
    try {
      if (norm === null) await api.deleteItemAsync(key);
      else await api.setItemAsync(key, norm);
      const stored = await read(key);
      return norm === null
        ? stored._tag === "Missing"
        : stored._tag === "Found" && stored.value === norm;
    } catch {
      return false;
    }
  };
  const store: SecretStore = {
    read: async (key) => {
      const s = await read(key);
      return s._tag === "Found" ? s.value : null;
    },
    writeSet: async (entries) => {
      const keys = Object.keys(entries);
      for (const k of keys) {
        if (await write(k, entries[k] ?? "")) continue;
        if (keys.length > 1)
          await Promise.allSettled(keys.map((x) => api.deleteItemAsync(x)));
        throw new SecretsNotSaved([k]);
      }
    },
    remove: (key) => api.deleteItemAsync(key),
  };
  return { read, store };
};
