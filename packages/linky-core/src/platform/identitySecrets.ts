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

export interface SecretStore {
  readonly read: (key: string) => Promise<string | null>;
  readonly writeSet: (
    entries: Readonly<Record<string, string>>,
  ) => Promise<void>;
  readonly remove: (key: string) => Promise<void>;
}

export class SecretsNotSaved extends Error {
  override readonly name = "SecretsNotSaved";
  readonly keys: ReadonlyArray<string>;

  constructor(keys: ReadonlyArray<string>) {
    super(`The device's secure storage did not save ${keys.join(", ")}`);
    this.keys = keys;
  }
}

export const IDENTITY_SECRET_KEYS = [
  NOSTR_NSEC_STORAGE_KEY,
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_SLIP39_SEED_STORAGE_KEY,
  CASHU_BIP85_MNEMONIC_STORAGE_KEY,
  INITIAL_MNEMONIC_STORAGE_KEY,
] as const;

export interface ActiveNsecWrite {
  readonly identitySource: IdentitySecretsWrite["identitySource"];
  readonly nsec: string;
  readonly switchedAtSec: number | null;
}

export const wipeLinkshuSeedBoundState = async (
  wallet: WalletPort,
  mnemonic: string,
): Promise<void> => {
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

export const makeIdentitySecrets = ({
  store,
  kv,
  wipeSeedBoundState,
}: {
  readonly store: SecretStore;
  readonly kv: KeyValuePort;
  readonly wipeSeedBoundState: (mnemonic: string) => Promise<void>;
}) => {
  const wipeIfCashuMnemonicChanges = async (next: string): Promise<void> => {
    const nextMnemonic = next.trim();
    if (!nextMnemonic) return;
    const current = (
      await store.read(CASHU_BIP85_MNEMONIC_STORAGE_KEY)
    )?.trim();
    if (current !== nextMnemonic) await wipeSeedBoundState(nextMnemonic);
  };

  const writeVerified = async (
    entries: Readonly<Record<string, string>>,
  ): Promise<void> => {
    await store.writeSet(entries);
    const keys = Object.keys(entries);
    const reads = await Promise.all(keys.map((key) => store.read(key)));
    const unsaved = keys.filter((key, i) => reads[i] !== entries[key]);
    if (unsaved.length > 0) throw new SecretsNotSaved(unsaved);
  };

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
    if (switchedAtSec && switchedAtSec > 0) {
      kv.setItem(
        NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
        String(switchedAtSec),
      );
    } else {
      kv.removeItem(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY);
    }
  };

  const accountSecretEntries = (secrets: IdentitySecretsWrite) => ({
    [NOSTR_SLIP39_SEED_STORAGE_KEY]: secrets.slip39Seed,
    [CASHU_BIP85_MNEMONIC_STORAGE_KEY]: secrets.cashuMnemonic,
    [INITIAL_MNEMONIC_STORAGE_KEY]: secrets.appMnemonic,
  });

  return {
    readCashuMnemonic: (): Promise<string | null> =>
      store.read(CASHU_BIP85_MNEMONIC_STORAGE_KEY),

    writeCashuMnemonic: async (cashuMnemonic: string): Promise<void> => {
      await wipeIfCashuMnemonicChanges(cashuMnemonic);
      await store.writeSet({
        [CASHU_BIP85_MNEMONIC_STORAGE_KEY]: cashuMnemonic,
      });
    },

    persistIdentity: async (secrets: IdentitySecretsWrite): Promise<void> => {
      await wipeIfCashuMnemonicChanges(secrets.cashuMnemonic);
      await store.writeSet({
        ...accountSecretEntries(secrets),
        [NOSTR_NSEC_STORAGE_KEY]: secrets.nsec,
      });
      writeSourceMarkers(secrets);
    },

    adoptIdentity: async (secrets: IdentitySecretsWrite): Promise<void> => {
      await wipeIfCashuMnemonicChanges(secrets.cashuMnemonic);
      const accountSecrets = accountSecretEntries(secrets);
      const identity = {
        ...accountSecrets,
        [NOSTR_NSEC_STORAGE_KEY]: secrets.nsec,
      };
      try {
        await writeVerified(accountSecrets);
        await writeVerified(identity);
      } catch (error) {
        if (await removeOwnValue(NOSTR_NSEC_STORAGE_KEY, secrets.nsec)) {
          await Promise.allSettled(
            Object.entries(accountSecrets).map(([k, v]) =>
              removeOwnValue(k, v),
            ),
          );
        }
        throw error instanceof SecretsNotSaved
          ? error
          : new SecretsNotSaved(Object.keys(identity));
      }
      writeSourceMarkers(secrets);
    },

    persistActiveNsec: async (write: ActiveNsecWrite): Promise<void> => {
      await store.writeSet({ [NOSTR_NSEC_STORAGE_KEY]: write.nsec });
      writeSourceMarkers(write);
    },

    clearIdentity: async (): Promise<void> => {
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
