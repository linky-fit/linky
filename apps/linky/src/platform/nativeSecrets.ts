import type { SecretStore } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";

/** The part of expo-secure-store the secrets port uses. */
export interface SecureStoreApi {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
  readonly deleteItemAsync: (key: string) => Promise<void>;
}

/** Thrown when the secure store did not keep a secret set; none of it stays behind. */
export class SecretsNotSaved extends Error {
  override readonly name = "SecretsNotSaved";

  readonly keys: ReadonlyArray<string>;

  constructor(keys: ReadonlyArray<string>) {
    super(`The device's secure storage did not save ${keys.join(", ")}`);
    this.keys = keys;
  }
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
      const saved = await Promise.all(
        keys.map((key) => write(key, entries[key] ?? "")),
      );
      const missed = keys.filter((_, index) => !saved[index]);
      if (missed.length === 0) return;
      // A partial set would sign in with secrets of two identities.
      await Promise.allSettled(keys.map((key) => api.deleteItemAsync(key)));
      throw new SecretsNotSaved(missed);
    },
    remove: (key) => api.deleteItemAsync(key),
  };

  return { read, store };
};
