import {
  makeIdentitySecrets,
  type ActiveNsecWrite,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type { IdentitySecretsWrite } from "@linky-fit/linky-core/platform/ports";
import {
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_SLIP39_SEED_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import {
  clearStoredPushNsec,
  setStoredPushNsec,
} from "@linky-fit/linky/platform/pushNsecStorage.web";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import { wipeLinkshuSeedBoundState } from "./linkshu/wipeLinkshuSeedBoundState";
import { isNativePlatform } from "./runtime";
import {
  readNativeSecret,
  readStoredSecret,
  removeNativeSecret,
  removeStoredSecret,
  writeStoredSecret,
} from "./secretStorage";
import {
  localStorageKv,
  safeLocalStorageRemove,
  safeLocalStorageSet,
} from "../utils/storage";

const PUSH_SECRET_MIRROR_TIMEOUT_MS = 1_500;

const mirrorPushNsecBestEffort = async (nsec: string): Promise<void> => {
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    await Promise.race([
      setStoredPushNsec(nsec).catch(() => undefined),
      new Promise<void>((resolve) => {
        timeoutId = globalThis.setTimeout(
          resolve,
          PUSH_SECRET_MIRROR_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timeoutId !== null) globalThis.clearTimeout(timeoutId);
  }
};

const nativeHolds = async (key: string, value: string): Promise<boolean> => {
  try {
    return (await readNativeSecret(key)) === asNonEmptyString(value);
  } catch {
    return false;
  }
};

const writeLocalSecret = (key: string, value: string): void => {
  const normalized = asNonEmptyString(value);
  if (normalized) safeLocalStorageSet(key, normalized);
  else safeLocalStorageRemove(key);
};

/**
 * Writes the secrets as one set. Boot reads the native store first, so when
 * it misses any of them the set is removed from it and boot reads the
 * complete localStorage copy instead of a mix of old and new secrets.
 */
const writeSecretSet = async (
  secrets: Readonly<Record<string, string>>,
): Promise<void> => {
  const entries = Object.entries(secrets);
  const writes = entries.map(([key, value]) => writeStoredSecret(key, value));
  if (!isNativePlatform()) {
    await Promise.all(writes);
    return;
  }
  await Promise.allSettled(writes);
  const held = await Promise.all(
    entries.map(([key, value]) => nativeHolds(key, value)),
  );
  const missed = entries.filter((_, index) => !held[index]);
  if (missed.length === 0) return;

  // A native write that throws skips its localStorage write.
  for (const [key, value] of entries) writeLocalSecret(key, value);
  const removals = await Promise.allSettled(
    entries.map(([key]) => removeNativeSecret(key)),
  );
  reportAppLog({
    tag: "secrets.nativeWriteRolledBack",
    summary: `Native secure storage missed ${missed.length} of ${entries.length} secrets; removed the set from it so boot reads localStorage`,
    payload: {
      keys: entries.map(([key]) => key),
      missed: missed.map(([key]) => key),
      notRemoved: entries
        .filter((_, index) => removals[index].status === "rejected")
        .map(([key]) => key),
    },
  });
};

// Wrapped, so tests that mock these modules still load this one.
const identitySecrets = makeIdentitySecrets({
  store: {
    read: (key) => readStoredSecret(key),
    writeSet: writeSecretSet,
    remove: (key) => removeStoredSecret(key),
  },
  kv: localStorageKv,
  wipeSeedBoundState: (mnemonic) => wipeLinkshuSeedBoundState(mnemonic),
});

export const readStoredAttachedNsec = async (): Promise<string | null> => {
  return readStoredSecret(NOSTR_ATTACHED_NSEC_STORAGE_KEY);
};

export const writeStoredAttachedNsec = async (nsec: string): Promise<void> => {
  await writeStoredSecret(NOSTR_ATTACHED_NSEC_STORAGE_KEY, nsec);
};

export const removeStoredAttachedNsec = async (): Promise<void> => {
  await removeStoredSecret(NOSTR_ATTACHED_NSEC_STORAGE_KEY);
};

export const readStoredSlip39Seed = async (): Promise<string | null> => {
  return readStoredSecret(NOSTR_SLIP39_SEED_STORAGE_KEY);
};

export const readStoredCashuMnemonic = identitySecrets.readCashuMnemonic;

export const writeStoredCashuMnemonic = identitySecrets.writeCashuMnemonic;

export const persistIdentitySecrets = async (
  secrets: IdentitySecretsWrite,
): Promise<void> => {
  await identitySecrets.persistIdentity(secrets);
  // The push-service mirror is auxiliary. IndexedDB can remain blocked by a
  // suspended tab or service worker, so it must never hold account restore on
  // the loading screen after the primary identity secrets are already saved.
  await mirrorPushNsecBestEffort(secrets.nsec);
};

// The port's save for a signed-out device; the Vite flows save with persistIdentitySecrets.
export const adoptIdentitySecrets = identitySecrets.adoptIdentity;

export const persistSyncedActiveNostrIdentity = async (
  write: ActiveNsecWrite,
): Promise<void> => {
  await identitySecrets.persistActiveNsec(write);
  await mirrorPushNsecBestEffort(write.nsec);
};

export const clearIdentitySecrets = async (): Promise<void> => {
  await identitySecrets.clearIdentity();
  await clearStoredPushNsec();
};
