import { describe, expect, it, vi } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import {
  makeIdentitySecrets,
  SecretsNotSaved,
  type SecretStore,
} from "./identitySecrets";

const memoryStore = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  const store: SecretStore = {
    read: (key) => Promise.resolve(items.get(key) ?? null),
    writeSet: (entries) => {
      for (const [key, value] of Object.entries(entries)) items.set(key, value);
      return Promise.resolve();
    },
    remove: (key) => Promise.resolve(void items.delete(key)),
  };
  return { items, store };
};

const identity = {
  appMnemonic: "app",
  cashuMnemonic: "cashu-new",
  identitySource: "derived",
  nsec: "nsec1new",
  slip39Seed: "slip39",
  switchedAtSec: null,
} as const;

const setup = (initial: Record<string, string> = {}) => {
  const { items, store } = memoryStore(initial);
  const { items: kvItems, kv } = memoryKv({
    "linky.nostr_identity_switched_at_sec.v1": "1",
  });
  const wipeSeedBoundState = vi.fn<(mnemonic: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const secrets = makeIdentitySecrets({ store, kv, wipeSeedBoundState });
  return { items, kvItems, secrets, wipeSeedBoundState };
};

describe("makeIdentitySecrets", () => {
  it("saves the identity's secrets and its source markers", async () => {
    const { items, kvItems, secrets } = setup();

    await secrets.persistIdentity(identity);

    expect(Object.fromEntries(items)).toEqual({
      "linky.nostr_nsec": "nsec1new",
      "linky.nostr_slip39_seed": "slip39",
      "linky.cashu_bip85_mnemonic": "cashu-new",
      "linky.initialMnemonic": "app",
    });
    expect(Object.fromEntries(kvItems)).toEqual({
      "linky.nostr_identity_source.v1": "derived",
    });
  });

  it("wipes the wallet state of a different cashu mnemonic before saving", async () => {
    const { secrets, wipeSeedBoundState } = setup({
      "linky.cashu_bip85_mnemonic": "cashu-old",
    });

    await secrets.persistIdentity(identity);
    await secrets.writeCashuMnemonic("cashu-new");

    expect(wipeSeedBoundState.mock.calls).toEqual([["cashu-new"]]);
  });

  it("rejects without writing the markers when the secure store refuses the set", async () => {
    const { items, kv } = memoryKv();
    const secrets = makeIdentitySecrets({
      store: {
        ...memoryStore().store,
        writeSet: () => Promise.reject(new Error("keychain refused")),
      },
      kv,
      wipeSeedBoundState: () => Promise.resolve(),
    });

    await expect(secrets.persistIdentity(identity)).rejects.toThrow(
      "keychain refused",
    );
    expect(items.size).toBe(0);
  });

  it("keeps the identity a switch would replace when the secure store refuses the new set", async () => {
    const saved = {
      "linky.nostr_nsec": "nsec1old",
      "linky.nostr_slip39_seed": "slip39-old",
      "linky.cashu_bip85_mnemonic": "cashu-old",
      "linky.initialMnemonic": "app-old",
    };
    const { items, store } = memoryStore(saved);
    const secrets = makeIdentitySecrets({
      store: {
        ...store,
        writeSet: (entries) =>
          "linky.cashu_bip85_mnemonic" in entries
            ? Promise.reject(new Error("quota exceeded"))
            : store.writeSet(entries),
      },
      kv: memoryKv().kv,
      wipeSeedBoundState: () => Promise.resolve(),
    });

    await expect(secrets.persistIdentity(identity)).rejects.toThrow(
      "quota exceeded",
    );
    expect(Object.fromEntries(items)).toEqual(saved);
  });

  it("clears the secrets and wipes the wallet state of the stored cashu mnemonic", async () => {
    const { items, kvItems, secrets, wipeSeedBoundState } = setup();
    await secrets.persistIdentity(identity);
    items.set("linky.nostr_attached_nsec", "nsec1attached");

    await secrets.clearIdentity();

    expect(items.size).toBe(0);
    expect(kvItems.size).toBe(0);
    expect(wipeSeedBoundState).toHaveBeenLastCalledWith("cashu-new");
  });

  describe("adopting an identity the store does not read back", () => {
    const whole = {
      "linky.nostr_nsec": "nsec1new",
      "linky.nostr_slip39_seed": "slip39",
      "linky.cashu_bip85_mnemonic": "cashu-new",
      "linky.initialMnemonic": "app",
    };
    const adopting = (
      override: (store: SecretStore) => Partial<SecretStore>,
    ) => {
      const { items, store } = memoryStore();
      const secrets = makeIdentitySecrets({
        store: { ...store, ...override(store) },
        kv: memoryKv().kv,
        wipeSeedBoundState: () => Promise.resolve(),
      });
      return { items, adopt: () => secrets.adoptIdentity(identity) };
    };
    const failingNsecRead = (store: SecretStore) => ({
      read: (key: string) =>
        key === "linky.nostr_nsec"
          ? Promise.reject(new Error("storage read failed"))
          : store.read(key),
    });

    it("removes the nsec, then the secrets it signs in with", async () => {
      let nsecReads = 0;
      const { items, adopt } = adopting((store) => ({
        // The verification's read fails once; the rollback's reads answer.
        read: (key) =>
          key === "linky.nostr_nsec" && ++nsecReads === 1
            ? Promise.reject(new Error("storage read failed"))
            : store.read(key),
      }));

      await expect(adopt()).rejects.toBeInstanceOf(SecretsNotSaved);
      expect(items.size).toBe(0);
    });

    it("keeps the secrets the nsec signs in with while it cannot tell the nsec is gone", async () => {
      const { items, adopt } = adopting(failingNsecRead);

      await expect(adopt()).rejects.toBeInstanceOf(SecretsNotSaved);
      expect(Object.fromEntries(items)).toEqual({
        ...whole,
        "linky.nostr_nsec": undefined,
      });
    });

    it("keeps the whole identity when the store refuses to remove the nsec", async () => {
      let nsecReads = 0;
      const { items, adopt } = adopting((store) => ({
        read: (key) =>
          key === "linky.nostr_nsec" && ++nsecReads === 1
            ? Promise.reject(new Error("storage read failed"))
            : store.read(key),
        remove: (key) =>
          key === "linky.nostr_nsec"
            ? Promise.reject(new Error("storage refused"))
            : store.remove(key),
      }));

      await expect(adopt()).rejects.toBeInstanceOf(SecretsNotSaved);
      expect(Object.fromEntries(items)).toEqual(whole);
    });
  });
});
