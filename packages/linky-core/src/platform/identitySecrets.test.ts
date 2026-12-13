import { describe, expect, it, vi } from "vitest";
import * as Plat from "../platform";
import { memoryKv, memorySecretStore as memStore } from "../testing/index";
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const id = {
  appMnemonic: "app",
  cashuMnemonic: "cashu-new",
  identitySource: "derived",
  nsec: "nsec1new",
  slip39Seed: "slip39",
  switchedAtSec: null,
} as const;
const whole = {
  "linky.nostr_nsec": "nsec1new",
  "linky.nostr_slip39_seed": "slip39",
  "linky.cashu_bip85_mnemonic": "cashu-new",
  "linky.initialMnemonic": "app",
};
const setup = (
  init: Record<string, string> = {},
  ov?: (s: Plat.SecretStore) => Partial<Plat.SecretStore>,
) => {
  const { items, store } = memStore(init);
  const { items: kvItems, kv } = memoryKv({
    "linky.nostr_identity_switched_at_sec.v1": "1",
  });
  const wipe = vi.fn<(m: string) => Promise<void>>(() => Promise.resolve());
  const secrets = Plat.makeIdentitySecrets({
    store: ov ? { ...store, ...ov(store) } : store,
    kv,
    wipeSeedBoundState: wipe,
  });
  return { items, kvItems, secrets, wipe };
};
describe("makeIdentitySecrets", () => {
  it("saves the identity's secrets and its source markers", async () => {
    const { items, kvItems, secrets } = setup();
    await secrets.persistIdentity(id);
    eq(Object.fromEntries(items), whole);
    eq(Object.fromEntries(kvItems), {
      "linky.nostr_identity_source.v1": "derived",
    });
  });
  it("wipes the wallet state of a different cashu mnemonic before saving", async () => {
    const { secrets, wipe } = setup({
      "linky.cashu_bip85_mnemonic": "cashu-old",
    });
    await secrets.persistIdentity(id);
    await secrets.writeCashuMnemonic("cashu-new");
    eq(wipe.mock.calls, [["cashu-new"]]);
  });
  it("rejects without writing the markers when the secure store refuses the set", async () => {
    const { items, kv } = memoryKv();
    const secrets = Plat.makeIdentitySecrets({
      store: {
        ...memStore().store,
        writeSet: () => Promise.reject(new Error("keychain refused")),
      },
      kv,
      wipeSeedBoundState: () => Promise.resolve(),
    });
    await expect(secrets.persistIdentity(id)).rejects.toThrow(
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
    const { items, secrets } = setup(saved, (s) => ({
      writeSet: (e) =>
        "linky.cashu_bip85_mnemonic" in e
          ? Promise.reject(new Error("quota exceeded"))
          : s.writeSet(e),
    }));
    await expect(secrets.persistIdentity(id)).rejects.toThrow("quota exceeded");
    eq(Object.fromEntries(items), saved);
  });
  it("clears the secrets and wipes the wallet state of the stored cashu mnemonic", async () => {
    const { items, kvItems, secrets, wipe } = setup();
    await secrets.persistIdentity(id);
    items.set("linky.nostr_attached_nsec", "nsec1attached");
    await secrets.clearIdentity();
    expect(items.size).toBe(0);
    expect(kvItems.size).toBe(0);
    expect(wipe).toHaveBeenLastCalledWith("cashu-new");
  });
  describe("adopting an identity the store does not read back", () => {
    const failOnce = (s: Plat.SecretStore) => {
      let n = 0;
      return (k: string) =>
        k === "linky.nostr_nsec" && ++n === 1
          ? Promise.reject(new Error("storage read failed"))
          : s.read(k);
    };
    it("removes the nsec, then the secrets it signs in with", async () => {
      const { items, secrets } = setup({}, (s) => ({ read: failOnce(s) }));
      await expect(secrets.adoptIdentity(id)).rejects.toBeInstanceOf(
        Plat.SecretsNotSaved,
      );
      expect(items.size).toBe(0);
    });
    it("keeps the secrets the nsec signs in with while it cannot tell the nsec is gone", async () => {
      const { items, secrets } = setup({}, (s) => ({
        read: (k) =>
          k === "linky.nostr_nsec"
            ? Promise.reject(new Error("storage read failed"))
            : s.read(k),
      }));
      await expect(secrets.adoptIdentity(id)).rejects.toBeInstanceOf(
        Plat.SecretsNotSaved,
      );
      eq(Object.fromEntries(items), {
        ...whole,
        "linky.nostr_nsec": undefined,
      });
    });
    it("keeps the whole identity when the store refuses to remove the nsec", async () => {
      const { items, secrets } = setup({}, (s) => ({
        read: failOnce(s),
        remove: (k) =>
          k === "linky.nostr_nsec"
            ? Promise.reject(new Error("storage refused"))
            : s.remove(k),
      }));
      await expect(secrets.adoptIdentity(id)).rejects.toBeInstanceOf(
        Plat.SecretsNotSaved,
      );
      eq(Object.fromEntries(items), whole);
    });
  });
});
