import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";

/** The part of expo-secure-store the secrets port uses. */
export interface SecureStoreApi {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
  readonly deleteItemAsync: (key: string) => Promise<void>;
}

/** The keychain on iOS and the Keystore on Android; there is no plaintext copy to fall back to. */
export const makeNativeSecrets = (api: SecureStoreApi) => {
  const read = async (key: string): Promise<SecretRead> => {
    try {
      const value = asNonEmptyString(await api.getItemAsync(key));
      return value === null ? { _tag: "Missing" } : { _tag: "Found", value };
    } catch (error) {
      return {
        _tag: "Unavailable",
        cause: getUnknownErrorMessage(error, "secure storage read failed"),
      };
    }
  };

  const write = async (key: string, value: string): Promise<boolean> => {
    const normalized = asNonEmptyString(value);
    try {
      if (normalized === null) await api.deleteItemAsync(key);
      else await api.setItemAsync(key, normalized);
      const stored = await read(key);
      return normalized === null
        ? stored._tag === "Missing"
        : stored._tag === "Found" && stored.value === normalized;
    } catch {
      return false;
    }
  };

  const store: SecretStore = {
    read: async (key) => {
      const stored = await read(key);
      return stored._tag === "Found" ? stored.value : null;
    },
    writeSet: async (entries) => {
      const keys = Object.keys(entries);
      for (const key of keys) {
        if (await write(key, entries[key] ?? "")) continue;
        // A partial set would sign in with secrets of two identities; a single
        // entry, like the active nsec, stays as the store holds it.
        if (keys.length > 1)
          await Promise.allSettled(keys.map((k) => api.deleteItemAsync(k)));
        throw new SecretsNotSaved([key]);
      }
    },
    remove: (key) => api.deleteItemAsync(key),
  };

  return { read, store };
};
