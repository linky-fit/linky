import { bip39MnemonicToSeed } from "@linky-fit/identity";
import { Bip39Seed, Restore, runLinkshu } from "@linky-fit/linkshu";
import { Effect } from "effect";
import { linkshuAppInspector } from "../inspector/linkshuInspector";
import { INITIAL_MNEMONIC_STORAGE_KEY } from "../lib/mnemonic";
import {
  CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
  NOSTR_SLIP39_SEED_STORAGE_KEY,
} from "../utils/constants";
import { forgetRecoveredMasterSecret } from "../utils/slip39Nostr";
import type { IdentitySecretsWrite, KeyValuePort, WalletPort } from "./ports";

/** A secure store's plain operations, as each platform implements them. */
export interface SecretStore {
  /** The stored value; null when absent, or unreadable on a store that cannot tell; rejects when the read failed. */
  readonly read: (key: string) => Promise<string | null>;
  /** Saves the entries as one set; rejects when the store kept none of them. */
  readonly writeSet: (
    entries: Readonly<Record<string, string>>,
  ) => Promise<void>;
  readonly remove: (key: string) => Promise<void>;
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

/** Every secure-store key an identity occupies. */
export const IDENTITY_SECRET_KEYS = [
  NOSTR_NSEC_STORAGE_KEY,
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_SLIP39_SEED_STORAGE_KEY,
  CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  INITIAL_MNEMONIC_STORAGE_KEY,
] as const;

/** An identity's secure-store entries besides the nsec, whose presence makes the device signed in. */
const accountSecretEntries = (
  secrets: IdentitySecretsWrite,
): Readonly<Record<string, string>> => ({
  [NOSTR_SLIP39_SEED_STORAGE_KEY]: secrets.slip39Seed,
  [CASHU_BIP85_MNEMONIC_STORAGE_KEY]: secrets.cashuMnemonic,
  [INITIAL_MNEMONIC_STORAGE_KEY]: secrets.appMnemonic,
});

export interface ActiveNsecWrite {
  readonly identitySource: IdentitySecretsWrite["identitySource"];
  readonly nsec: string;
  readonly switchedAtSec: number | null;
}

/**
 * Runs linkshu `Restore.wipeSeedBoundState` over the wallet store: every
 * deterministic counter, restore cursor and counter lease goes, because they
 * describe positions only one seed reproduces. Failures are logged, not
 * thrown: identity persistence must not fail over wallet state, and storage
 * that is unavailable holds no stale state to outlive it.
 */
export const wipeLinkshuSeedBoundState = async (
  wallet: WalletPort,
  mnemonic: string,
): Promise<void> => {
  // Migrates first, so the wipe also clears counters bound to the old seed.
  wallet.prepareStorage?.();
  try {
    await runLinkshu(
      {
        bip39Seed: Bip39Seed.make(
          await Effect.runPromise(bip39MnemonicToSeed(mnemonic)),
        ),
        keyValueStore: wallet.keyValueStore,
        inspector: linkshuAppInspector,
      },
      Effect.flatMap(Restore, (restore) => restore.wipeSeedBoundState),
    );
  } catch (error) {
    console.warn("[linky] linkshu seed-bound state wipe failed", error);
  }
};

/**
 * The identity secrets' write paths over a platform's secure store. The
 * identity source markers go to `kv`, which holds nothing secret;
 * `wipeSeedBoundState` is `wipeLinkshuSeedBoundState` over the wallet store.
 */
export const makeIdentitySecrets = ({
  store,
  kv,
  wipeSeedBoundState,
}: {
  readonly store: SecretStore;
  readonly kv: KeyValuePort;
  readonly wipeSeedBoundState: (mnemonic: string) => Promise<void>;
}) => {
  // Counters, restore cursors and leases are bound to the cashu mnemonic that
  // wrote them, so they go before a different one's runtime reads them; also
  // when no prior mnemonic is readable, since their seed is then already gone.
  const wipeIfCashuMnemonicChanges = async (next: string): Promise<void> => {
    const nextMnemonic = next.trim();
    if (!nextMnemonic) return;
    const current = (
      await store.read(CASHU_BIP85_MNEMONIC_STORAGE_KEY)
    )?.trim();
    if (current !== nextMnemonic) await wipeSeedBoundState(nextMnemonic);
  };

  // A store can drop a write silently, so each set is read back as boot reads it.
  const writeVerified = async (
    entries: Readonly<Record<string, string>>,
  ): Promise<void> => {
    await store.writeSet(entries);
    const keys = Object.keys(entries);
    const reads = await Promise.all(keys.map((key) => store.read(key)));
    const unsaved = keys.filter((key, index) => reads[index] !== entries[key]);
    if (unsaved.length > 0) throw new SecretsNotSaved(unsaved);
  };

  /**
   * Removes `value` from `key` unless another writer stored something else
   * since; true once the store no longer holds `value`. A read that fails
   * counts as still holding it.
   */
  const removeOwnValue = async (
    key: string,
    value: string,
  ): Promise<boolean> => {
    const holds = () =>
      store.read(key).then(
        (stored) => stored === value,
        () => true,
      );
    if (!(await holds())) return true;
    await store.remove(key).catch(() => undefined);
    return !(await holds());
  };

  const writeSourceMarkers = ({
    identitySource,
    switchedAtSec,
  }: Pick<ActiveNsecWrite, "identitySource" | "switchedAtSec">): void => {
    kv.setItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY, identitySource);
    if (switchedAtSec && switchedAtSec > 0)
      kv.setItem(
        NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
        String(switchedAtSec),
      );
    else kv.removeItem(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY);
  };

  return {
    readCashuMnemonic: (): Promise<string | null> =>
      store.read(CASHU_BIP85_MNEMONIC_STORAGE_KEY),

    /** Saves a generated cashu mnemonic, first wiping the wallet state bound to a different one. */
    writeCashuMnemonic: async (cashuMnemonic: string): Promise<void> => {
      await wipeIfCashuMnemonicChanges(cashuMnemonic);
      await store.writeSet({
        [CASHU_BIP85_MNEMONIC_STORAGE_KEY]: cashuMnemonic,
      });
    },

    /** Saves a new identity's secrets; rejects when the secure store refused them. */
    persistIdentity: async (secrets: IdentitySecretsWrite): Promise<void> => {
      await wipeIfCashuMnemonicChanges(secrets.cashuMnemonic);
      await store.writeSet({
        [NOSTR_NSEC_STORAGE_KEY]: secrets.nsec,
        [NOSTR_SLIP39_SEED_STORAGE_KEY]: secrets.slip39Seed,
        [CASHU_BIP85_MNEMONIC_STORAGE_KEY]: secrets.cashuMnemonic,
        [INITIAL_MNEMONIC_STORAGE_KEY]: secrets.appMnemonic,
      });
      writeSourceMarkers(secrets);
    },

    /**
     * Saves a signed-out device's new identity, the nsec only once the rest
     * reads back. Rejects with `SecretsNotSaved` when the store did not keep
     * it, after removing each secret that still holds the value it wrote.
     */
    adoptIdentity: async (secrets: IdentitySecretsWrite): Promise<void> => {
      await wipeIfCashuMnemonicChanges(secrets.cashuMnemonic);
      const accountSecrets = accountSecretEntries(secrets);
      const identity = {
        ...accountSecrets,
        [NOSTR_NSEC_STORAGE_KEY]: secrets.nsec,
      };
      try {
        await writeVerified(accountSecrets);
        // The whole set again, so a store that falls back per set keeps the identity in one place.
        await writeVerified(identity);
      } catch (error) {
        // While the nsec stays, the secrets it signs in with stay beside it.
        if (await removeOwnValue(NOSTR_NSEC_STORAGE_KEY, secrets.nsec))
          await Promise.allSettled(
            Object.entries(accountSecrets).map(([key, value]) =>
              removeOwnValue(key, value),
            ),
          );
        throw error instanceof SecretsNotSaved
          ? error
          : new SecretsNotSaved(Object.keys(identity));
      }
      writeSourceMarkers(secrets);
    },

    /** Switches the active nsec, keeping the rest of the identity. */
    persistActiveNsec: async (write: ActiveNsecWrite): Promise<void> => {
      await store.writeSet({ [NOSTR_NSEC_STORAGE_KEY]: write.nsec });
      writeSourceMarkers(write);
    },

    /** Removes the identity's secrets and the wallet state bound to its cashu mnemonic. */
    clearIdentity: async (): Promise<void> => {
      // A different seed logging in later would otherwise inherit offsets that
      // break NUT-09 restore; an unreadable mnemonic is covered by the wipe on write.
      const current = (
        await store.read(CASHU_BIP85_MNEMONIC_STORAGE_KEY)
      )?.trim();
      if (current) await wipeSeedBoundState(current);
      await Promise.all(IDENTITY_SECRET_KEYS.map(store.remove));
      kv.removeItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY);
      kv.removeItem(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY);
      forgetRecoveredMasterSecret();
    },
  };
};

export type IdentitySecrets = ReturnType<typeof makeIdentitySecrets>;
